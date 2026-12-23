import pool from "../lib/pg.js";
import User from "../models/User.js";
import cloudinary from "../lib/cloudinary.js";
import { io, getReceiverSocketId } from "../lib/socket.js";
import streamifier from "streamifier";
import { sendMessageEmailIfNeeded } from "../lib/notificationHelper.js";

// ─── HELPER ───────────────────────────────────────────────────────────────────

// PostgreSQL column names use snake_case (sender_id, created_at)
// but the frontend expects camelCase (_id, senderId, createdAt)
// this function converts every row before we send it in the response
function rowToMessage(row) {
  return {
    _id: row.id,
    senderId: row.sender_id,
    receiverId: row.receiver_id,
    groupId: row.group_id,     // null for DMs, set for group messages
    text: row.text,
    image: row.image,          // Cloudinary URL or null
    audio: row.audio,          // Cloudinary URL or null
    sticker: row.sticker,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

// ─── GET ALL CONTACTS ─────────────────────────────────────────────────────────

// Returns every registered user except the logged-in user
// Used specifically in the "Add Members" picker when creating a new group
export const getAllContacts = async (req, res) => {
  try {
    const loggedUserId = req.user._id;
    // $ne = "not equal" — excludes the current user from the results
    const filteredUsers = await User.find({ _id: { $ne: loggedUserId } }).select("-password");
    res.status(200).json(filteredUsers);
  } catch (err) {
    console.error("Error fetching contacts:", err);
    res.status(500).json({ message: "Internal server error" });
  }
};

// ─── GET DM MESSAGES ──────────────────────────────────────────────────────────

// Loads the conversation between the logged-in user and one other user
// Uses cursor-based pagination — loads 30 messages at a time
// ?before=<ISO timestamp> tells us where to start — returns messages older than that point
// On first load (no cursor) it returns the latest 30 messages
export const getMessagesByUserId = async (req, res) => {
  try {
    const myId = req.user._id.toString();
    const otherId = req.params.id;

    // guard: if the other user was deleted, return a clear error code the frontend can handle
    const otherUserExists = await User.exists({ _id: otherId });
    if (!otherUserExists) {
      return res.status(404).json({ message: "This user no longer exists.", code: "USER_NOT_FOUND" });
    }

    const { before } = req.query;
    const LIMIT = 30;
    let rows;

    if (before) {
      // load 30 messages older than the cursor, then flip to ASC for display
      // NOTE: both OR conditions must include the created_at < $3 filter
      //       so the whole WHERE is wrapped correctly with parentheses
      ({ rows } = await pool.query(
        `SELECT * FROM (
           SELECT * FROM dm_messages
           WHERE (
             (sender_id = $1 AND receiver_id = $2)
             OR
             (sender_id = $2 AND receiver_id = $1)
           )
           AND created_at < $3
           ORDER BY created_at DESC
           LIMIT $4
         ) sub
         ORDER BY created_at ASC`,
        [myId, otherId, before, LIMIT]
      ));
    } else {
      // first load — get the most recent 30 messages, then flip to ASC for display
      ({ rows } = await pool.query(
        `SELECT * FROM (
           SELECT * FROM dm_messages
           WHERE (
             (sender_id = $1 AND receiver_id = $2)
             OR
             (sender_id = $2 AND receiver_id = $1)
           )
           ORDER BY created_at DESC
           LIMIT $3
         ) sub
         ORDER BY created_at ASC`,
        [myId, otherId, LIMIT]
      ));
    }

    // if we got a full page of 30, there are probably more above — give the client the cursor
    // the cursor is the oldest message's timestamp — client passes it as ?before= next time
    // null means we've reached the beginning of the conversation
    const nextCursor = rows.length === LIMIT ? rows[0].created_at : null;

    res.status(200).json({ messages: rows.map(rowToMessage), nextCursor });
  } catch (error) {
    console.error("Error in getMessagesByUserId:", error.message);
    res.status(500).json({ error: "Internal server error" });
  }
};

// ─── SEND DM (TEXT / IMAGE / STICKER) ────────────────────────────────────────

// Saves the message to PostgreSQL then emits it to both users via Socket.io
// If the receiver is offline, fires an email notification (fire-and-forget)
export const sendMessage = async (req, res) => {
  try {
    const { text, image, sticker, receiverId: receiverFromBody } = req.body;
    const receiverId = req.params.id || receiverFromBody;
    const senderId = req.user._id.toString();

    if (!receiverId) return res.status(400).json({ message: "Receiver id is required." });
    if (!text && !image && !sticker) return res.status(400).json({ message: "Text, image, or sticker is required." });
    if (senderId === receiverId.toString()) return res.status(400).json({ message: "Cannot send messages to yourself." });

    const receiverExists = await User.exists({ _id: receiverId });
    if (!receiverExists) return res.status(404).json({ message: "Receiver not found." });

    // if an image was sent, upload it to Cloudinary and store the hosted URL
    // images are sent from the frontend as base64 strings
    let imageUrl;
    if (image) {
      const uploadResponse = await cloudinary.uploader.upload(image);
      imageUrl = uploadResponse.secure_url;
    }

    // persist the message to PostgreSQL
    const { rows } = await pool.query(
      `INSERT INTO dm_messages (sender_id, receiver_id, text, image, sticker)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING *`,
      [senderId, receiverId, text || null, imageUrl || null, sticker || null]
    );

    const newMessage = rowToMessage(rows[0]);

    // look up both users' socket IDs from Redis in parallel
    const [receiverSocketId, senderSocketId] = await Promise.all([
      getReceiverSocketId(receiverId),
      getReceiverSocketId(senderId),
    ]);

    // deliver the message in real time to the receiver
    if (receiverSocketId) io.to(receiverSocketId).emit("newMessage", newMessage);

    // also emit to the sender so all their open tabs stay in sync
    if (senderSocketId) io.to(senderSocketId).emit("newMessage", newMessage);

    // if the receiver has no active socket they are offline — send an email notification
    // .catch(() => {}) makes this fire-and-forget so a failed email never breaks the response
    sendMessageEmailIfNeeded(receiverId, senderId, text || "📷 Image").catch(() => { });

    res.status(201).json(newMessage);
  } catch (error) {
    console.error("Error in sendMessage:", error.message);
    res.status(500).json({ error: "Internal server error" });
  }
};

// ─── GET CHAT PARTNERS ────────────────────────────────────────────────────────

// Returns the list of users the logged-in user has exchanged DMs with,
// sorted by the most recent message timestamp (newest first).
// Each entry includes a lastMessageAt field so the frontend can maintain
// real-time sort order without re-fetching.
export const getChatPartners = async (req, res) => {
  try {
    const loggedInUserId = req.user._id.toString();

    // For each partner, also grab the latest message timestamp so the
    // frontend can sort chats by recency and bubble chats up on new messages.
    const { rows } = await pool.query(
      `SELECT
         CASE WHEN sender_id = $1 THEN receiver_id ELSE sender_id END AS partner_id,
         MAX(created_at) AS last_message_at
       FROM dm_messages
       WHERE receiver_id IS NOT NULL
         AND group_id IS NULL
         AND (sender_id = $1 OR receiver_id = $1)
       GROUP BY partner_id
       ORDER BY last_message_at DESC`,
      [loggedInUserId]
    );

    const partnerIds = rows.map((r) => r.partner_id);
    // Build a lookup of partnerId → lastMessageAt so we can attach it after
    // fetching the MongoDB User documents.
    const lastMessageAtMap = {};
    rows.forEach((r) => { lastMessageAtMap[r.partner_id] = r.last_message_at; });

    // messages are in PostgreSQL but user profiles are in MongoDB — fetch profiles here
    const chatPartners = await User.find({ _id: { $in: partnerIds } }).select("-password");

    // Merge the lastMessageAt timestamp into each User object and preserve the
    // ORDER BY from the SQL query (mongoose returns in arbitrary order).
    const sorted = partnerIds
      .map((id) => {
        const user = chatPartners.find((u) => u._id.toString() === id);
        if (!user) return null;
        return { ...user.toObject(), lastMessageAt: lastMessageAtMap[id] };
      })
      .filter(Boolean);

    res.status(200).json(sorted);
  } catch (error) {
    console.error("Error in getChatPartners:", error.message);
    res.status(500).json({ error: "Internal server error" });
  }
};

// ─── SEND AUDIO DM ────────────────────────────────────────────────────────────

// Audio comes in as a binary file (multipart/form-data via multer)
// multer stores it in memory as a Buffer — we stream that buffer to Cloudinary
// Cloudinary requires resource_type "video" for audio files (audio is a subset of video in their API)
function streamUploadToCloudinary(buffer) {
  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      { resource_type: "video", folder: "chat_audio", public_id: `audio_${Date.now()}` },
      (error, result) => (error ? reject(error) : resolve(result))
    );
    // streamifier converts the Buffer into a readable stream so we can .pipe() it
    streamifier.createReadStream(buffer).pipe(stream);
  });
}

export const sendAudioMessage = async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ message: "Audio file is required." });

    const receiverId = req.params.id || req.body.receiverId;
    const senderId = req.user._id.toString();

    if (!receiverId) return res.status(400).json({ message: "Receiver id is required." });
    if (senderId === receiverId.toString()) return res.status(400).json({ message: "Cannot send messages to yourself." });

    const receiverExists = await User.exists({ _id: receiverId });
    if (!receiverExists) return res.status(404).json({ message: "Receiver not found." });

    // upload the audio buffer to Cloudinary, get back the hosted URL
    const result = await streamUploadToCloudinary(req.file.buffer);

    // save message row with the audio URL — text, image, sticker are null for audio messages
    const { rows } = await pool.query(
      `INSERT INTO dm_messages (sender_id, receiver_id, audio)
       VALUES ($1, $2, $3)
       RETURNING *`,
      [senderId, receiverId, result.secure_url]
    );

    const newMessage = rowToMessage(rows[0]);

    // same real-time delivery as text messages
    const [receiverSocketId, senderSocketId] = await Promise.all([
      getReceiverSocketId(receiverId),
      getReceiverSocketId(senderId),
    ]);
    if (receiverSocketId) io.to(receiverSocketId).emit("newMessage", newMessage);
    if (senderSocketId) io.to(senderSocketId).emit("newMessage", newMessage);

    sendMessageEmailIfNeeded(receiverId, senderId, "🎵 Audio message").catch(() => { });

    res.status(201).json(newMessage);
  } catch (error) {
    console.error("Error in sendAudioMessage:", error.message);
    res.status(500).json({ error: "Internal server error" });
  }
};
