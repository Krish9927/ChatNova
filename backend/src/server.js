import express from 'express'
import dotenv from 'dotenv'
import authRoutes from './routes/auth.route.js';
import messageRoutes from './routes/message.route.js';
import groupRoutes from './routes/group.route.js';
import friendRoutes from './routes/friend.route.js';
import roomRoutes from './routes/room.route.js';
import translateRoutes from './routes/translate.route.js';
import dashboardRoutes from './routes/dashboard.route.js';
import path from 'path';
import { connectDB } from './lib/db.js';
import { initPostgresDB } from './lib/db-init.js';
import { connectRedis } from './lib/redis.js';
import { ENV } from './lib/env.js';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import { io, app, server, attachRedisAdapter } from './lib/socket.js';

// allow requests only from our frontend — credentials:true lets cookies be sent cross-origin
app.use(cors({ origin: ENV.CLIENT_URL, credentials: true }));

// parse cookies so we can read the JWT from req.cookies.jwt
app.use(cookieParser());

// allow large payloads (images are sent as base64 strings which can be big)
const jsonLimit = "50mb";
app.use(express.json({ limit: jsonLimit }));
app.use(express.urlencoded({ extended: true, limit: jsonLimit }));

const __dirname = path.resolve();
const PORT = ENV.PORT || 3001;

// ─── ROUTES ───────────────────────────────────────────────────────────────────
app.use("/api/auth", authRoutes);         // signup, login, OTP, profile
app.use("/api/messages", messageRoutes);  // DMs — send, get, audio
app.use("/api/groups", groupRoutes);      // group CRUD + group messages
app.use("/api/friends", friendRoutes);    // friend requests + search
app.use("/api/rooms", roomRoutes);        // public chat rooms
app.use("/api/translate", translateRoutes); // message translation
app.use("/api/dashboard", dashboardRoutes); // stats / admin dashboard


// in production, serve the built React app for any route not matched above
if (ENV.NODE_ENV === "production") {
    app.use(express.static(path.join(__dirname, "../frontend/dist")));
    app.get("*", (_, res) => {
        res.sendFile(path.join(__dirname, "../frontend/dist/index.html"));
    });
}

// ─── STARTUP ──────────────────────────────────────────────────────────────────
// wait for MongoDB, PostgreSQL, and Redis to all be ready before starting the server
Promise.all([connectDB(), initPostgresDB(), connectRedis()])
    .then(() => {
        // Redis adapter must be attached AFTER the Redis clients have connected
        attachRedisAdapter();
        server.listen(PORT, () => {
            console.log(`Server is running on port ${PORT}`);
        });
    })
    .catch((err) => {
        console.error('Failed to initialize databases, server not started:', err);
        process.exit(1);
    });

// ─── GLOBAL ERROR HANDLER ─────────────────────────────────────────────────────
// catches any error passed to next(err) anywhere in the app
app.use((err, req, res, next) => {
    if (err && err.type === 'entity.parse.failed') {
        return res.status(400).json({ message: 'Invalid JSON payload' });
    }
    if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
        return res.status(400).json({ message: 'Malformed JSON' });
    }
    // file / image too large
    if (err && (err.status === 413 || err.type === 'entity.too.large')) {
        return res.status(413).json({ message: 'Request entity too large' });
    }
    if (err) {
        console.error('Unhandled error:', err);
        return res.status(err.status || 500).json({ message: err.message || 'Internal server error' });
    }
    next();
});
