import { Server } from "socket.io";
import { createAdapter } from "@socket.io/redis-adapter";
import http from "http";
import express from "express";
import { ENV } from "./env.js";
import { socketAuthMiddleware } from "../middleware/socket.auth.middleware.js";
import { pubClient, subClient, redisClient } from "./redis.js";
import pool from "./pg.js";

// we create express app and HTTP server here because Socket.io must attach to the same HTTP server
const app = express();
const server = http.createServer(app);

// create Socket.io server - only accept connections from our frontend URL
const io = new Server(server, {
  cors: {
    origin: [ENV.CLIENT_URL],
    credentials: true,
  },
});

// every socket connection must pass JWT auth before being accepted
io.use(socketAuthMiddleware);

// PRESENCE HELPERS (Redis-backed)
// key: "user:online:<userId>"  value: socketId
// Redis is used instead of a plain JS Map so presence works across multiple server instances

const PRESENCE_TTL = 35; // seconds - key auto-expires if disconnect never fires (e.g. server crash)

// save userId -> socketId in Redis when user connects
export const setUserOnline = async (userId, socketId) => {
  try {
    await redisClient.set(`user:online:${userId}`, socketId, { EX: PRESENCE_TTL });
  } catch (err) {
    console.error("[redis] setUserOnline error:", err);
  }
};

// remove the key when user disconnects
export const setUserOffline = async (userId) => {
  try {
    await redisClient.del(`user:online:${userId}`);
  } catch (err) {
    console.error("[redis] setUserOffline error:", err);
  }
};

// get all currently online user IDs - used to broadcast the green-dot presence list
export const getOnlineUserIds = async () => {
  try {
    const keys = await redisClient.keys("user:online:*");
    return keys.map((key) => key.replace("user:online:", ""));
  } catch (err) {
    console.error("[redis] getOnlineUserIds error:", err);
    return [];
  }
};

// get the socketId of one specific user - used in controllers to send direct events
// e.g. "new message for user X" -> look up their socketId -> io.to(socketId).emit(...)
export const getReceiverSocketId = async (userId) => {
  try {
    return await redisClient.get(`user:online:${userId}`);
  } catch (err) {
    console.error("[redis] getReceiverSocketId error:", err);
    return null;
  }
};

// attach Redis adapter so Socket.io events work across multiple server instances
// must be called AFTER Redis clients have connected (see server.js startup)
export const attachRedisAdapter = () => {
  io.adapter(createAdapter(pubClient, subClient));
  console.log("[socket] Redis adapter attached.");
};

// CONNECTION HANDLER - runs every time a new authenticated socket connects
io.on("connection", async (socket) => {
  const userId = socket.userId; // set by socketAuthMiddleware

  // mark user as online in Redis and tell all clients the updated presence list
  await setUserOnline(userId, socket.id);

  const broadcastPresence = async () => {
    const onlineIds = await getOnlineUserIds();
    io.emit("getOnlineUsers", onlineIds);  // frontend uses this to show green dots
    io.emit("presence_update", onlineIds);
  };
  await broadcastPresence();

  // heartbeat: refresh Redis TTL every 25s so active users never expire
  const heartbeat = setInterval(async () => {
    await setUserOnline(userId, socket.id);
  }, 25000);

  // PUBLIC ROOM EVENTS

  // user enters a public chat room
  socket.on("join_room", (roomId) => {
    if (!roomId) return;
    socket.join(roomId);
    socket.to(roomId).emit("user_joined", { userId: socket.userId, username: socket.user.username });
  });

  // user leaves a public chat room
  socket.on("leave_room", (roomId) => {
    if (!roomId) return;
    socket.leave(roomId);
    socket.to(roomId).emit("user_left", { userId: socket.userId, username: socket.user.username });
  });

  // user sends a message in a room - save to PostgreSQL first then broadcast
  socket.on("send_message", async (data) => {
    const { roomId, content } = data;
    if (!roomId || !content) return;
    try {
      const { rows } = await pool.query(
        `INSERT INTO messages (room_id, sender_id, content)
         VALUES ($1, $2, $3)
         RETURNING id, room_id, sender_id, content, created_at`,
        [roomId, socket.userId, content]
      );
      // broadcast the saved row (with DB-generated id and timestamp) to everyone in the room
      io.to(roomId).emit("new_message", rows[0]);
    } catch (error) {
      console.error("[postgres] Error saving message:", error);
    }
  });

  // DM TYPING INDICATORS - sent only to the specific receiver, not broadcast to everyone
  socket.on("dm_typing_start", async (receiverId) => {
    if (!receiverId) return;
    const receiverSocketId = await getReceiverSocketId(receiverId);
    if (receiverSocketId) {
      io.to(receiverSocketId).emit("dm_typing_start", {
        senderId: socket.userId,
        senderName: socket.user.username,
      });
    }
  });

  socket.on("dm_typing_stop", async (receiverId) => {
    if (!receiverId) return;
    const receiverSocketId = await getReceiverSocketId(receiverId);
    if (receiverSocketId) {
      io.to(receiverSocketId).emit("dm_typing_stop", { senderId: socket.userId });
    }
  });

  // ROOM TYPING INDICATORS - broadcast to everyone else in the room
  // socket.to() sends to everyone in the room EXCEPT the sender
  socket.on("typing_start", (roomId) => {
    if (!roomId) return;
    socket.to(roomId).emit("typing_start", { userId: socket.userId, username: socket.user.username });
  });

  socket.on("typing_stop", (roomId) => {
    if (!roomId) return;
    socket.to(roomId).emit("typing_stop", { userId: socket.userId, username: socket.user.username });
  });

  // DISCONNECT
  socket.on("disconnect", async () => {
    clearInterval(heartbeat);       // stop refreshing the Redis TTL
    await setUserOffline(userId);   // remove this user's key from Redis
    await broadcastPresence();      // tell everyone their presence list has changed
  });
});

export { io, app, server };
