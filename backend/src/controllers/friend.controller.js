import FriendRequest from "../models/FriendRequest.js";
import User from "../models/User.js";
import { io, getReceiverSocketId } from "../lib/socket.js";
import { sendFriendRequestEmailIfNeeded } from "../lib/notificationHelper.js";

// ─── SEARCH USERS ─────────────────────────────────────────────────────────────

// Searches users by name or email but filters out:
//  - the logged-in user themselves
//  - users they are already friends with
//  - users who have a pending request (sent or received)
// This ensures the search results only show people you can actually add
export const searchUsers = async (req, res) => {
    try {
        const { q } = req.query;
        if (!q?.trim()) return res.status(200).json([]);

        const myId = req.user._id;

        // get IDs of all accepted friends
        const accepted = await FriendRequest.find({
            status: "accepted",
            $or: [{ sender: myId }, { receiver: myId }],
        });
        const friendIds = accepted.map((r) =>
            r.sender.toString() === myId.toString() ? r.receiver : r.sender
        );

        // get IDs involved in any pending request (both sides)
        const pending = await FriendRequest.find({
            status: "pending",
            $or: [{ sender: myId }, { receiver: myId }],
        });
        const pendingIds = pending.flatMap((r) => [r.sender, r.receiver]);

        // combine all IDs to exclude from search results
        const excludeIds = [...new Set([myId, ...friendIds, ...pendingIds])];

        // $nin = "not in" — excludes all those IDs from the search
        // $regex with $options:"i" = case-insensitive partial match
        const users = await User.find({
            _id: { $nin: excludeIds },
            isVerified: true,
            $or: [
                { username: { $regex: q, $options: "i" } },
                { email: { $regex: q, $options: "i" } },
            ],
        })
            .select("username email profilePic")
            .limit(20);

        res.status(200).json(users);
    } catch (err) {
        console.error("searchUsers error:", err);
        res.status(500).json({ message: "Internal server error" });
    }
};

// ─── GET FRIENDS ──────────────────────────────────────────────────────────────

// Returns all accepted friends for the logged-in user
// Also cleans up any stale records where the other user was deleted from the DB
export const getFriends = async (req, res) => {
    try {
        const myId = req.user._id;
        const requests = await FriendRequest.find({
            status: "accepted",
            $or: [{ sender: myId }, { receiver: myId }],
        })
            .populate("sender", "username profilePic")
            .populate("receiver", "username profilePic");

        const valid = [];
        const staleIds = [];

        for (const r of requests) {
            // determine which side of the request is the "other" person
            const other = r.sender._id.toString() === myId.toString() ? r.receiver : r.sender;

            if (!other || !other._id) {
                // the other user no longer exists in the DB — mark this record for cleanup
                staleIds.push(r._id);
            } else {
                valid.push(other);
            }
        }

        // delete orphaned records fire-and-forget so it doesn't delay the response
        if (staleIds.length > 0) {
            FriendRequest.deleteMany({ _id: { $in: staleIds } }).catch((err) =>
                console.error("getFriends: stale cleanup failed", err.message)
            );
        }

        res.status(200).json(valid);
    } catch (err) {
        console.error("getFriends error:", err.message);
        res.status(500).json({ message: "Internal server error" });
    }
};

// ─── GET PENDING REQUESTS ─────────────────────────────────────────────────────

// Returns all incoming friend requests waiting for the logged-in user to respond
export const getPendingRequests = async (req, res) => {
    try {
        const requests = await FriendRequest.find({
            receiver: req.user._id,
            status: "pending",
        }).populate("sender", "username profilePic email");
        res.status(200).json(requests);
    } catch (err) {
        res.status(500).json({ message: "Internal server error" });
    }
};

// ─── GET SENT REQUESTS ────────────────────────────────────────────────────────

// Returns all outgoing friend requests the logged-in user has sent but not yet accepted
export const getSentRequests = async (req, res) => {
    try {
        const requests = await FriendRequest.find({
            sender: req.user._id,
            status: "pending",
        }).populate("receiver", "username profilePic email");
        res.status(200).json(requests);
    } catch (err) {
        res.status(500).json({ message: "Internal server error" });
    }
};

// ─── SEND FRIEND REQUEST ──────────────────────────────────────────────────────

// Creates a new FriendRequest document and notifies the receiver in real time
export const sendRequest = async (req, res) => {
    try {
        const senderId = req.user._id;
        const { receiverId } = req.body;

        if (!receiverId) return res.status(400).json({ message: "receiverId required" });
        if (senderId.toString() === receiverId)
            return res.status(400).json({ message: "Cannot add yourself" });

        const receiverExists = await User.exists({ _id: receiverId });
        if (!receiverExists) return res.status(404).json({ message: "User not found" });

        // check if any request already exists between these two users in either direction
        const existing = await FriendRequest.findOne({
            $or: [
                { sender: senderId, receiver: receiverId },
                { sender: receiverId, receiver: senderId },
            ],
        });
        if (existing) {
            if (existing.status === "accepted")
                return res.status(400).json({ message: "Already friends" });
            if (existing.status === "pending")
                return res.status(400).json({ message: "Request already sent" });
        }

        const request = new FriendRequest({ sender: senderId, receiver: receiverId });
        await request.save();

        // populate sender/receiver profiles so the frontend can display names and avatars
        const populated = await FriendRequest.findById(request._id)
            .populate("sender", "username profilePic")
            .populate("receiver", "username profilePic");

        // if the receiver is online, push the notification to their screen in real time
        const receiverSocket = await getReceiverSocketId(receiverId);
        if (receiverSocket) io.to(receiverSocket).emit("friendRequest", populated);

        // if offline, send an email notification (fire-and-forget)
        sendFriendRequestEmailIfNeeded(receiverId, senderId).catch(() => { });

        res.status(201).json(populated);
    } catch (err) {
        // duplicate key error from the unique index — request already exists
        if (err.code === 11000)
            return res.status(400).json({ message: "Request already sent" });
        console.error("sendRequest:", err.message);
        res.status(500).json({ message: "Internal server error" });
    }
};

// ─── RESPOND TO REQUEST ───────────────────────────────────────────────────────

// Handles both accept and reject in one endpoint
// action = "accept" → status becomes "accepted" → both users are now friends
// action = "reject" → status becomes "rejected" → sender is notified
export const respondToRequest = async (req, res) => {
    try {
        const { requestId } = req.params;
        const { action } = req.body; // "accept" or "reject"
        const myId = req.user._id;

        const request = await FriendRequest.findById(requestId)
            .populate("sender", "username profilePic")
            .populate("receiver", "username profilePic");

        if (!request) return res.status(404).json({ message: "Request not found" });

        // only the receiver can respond to a request — not the sender
        if (request.receiver._id.toString() !== myId.toString())
            return res.status(403).json({ message: "Not your request" });

        // prevent responding to a request that was already handled
        if (request.status !== "pending")
            return res.status(400).json({ message: "Request already handled" });

        if (action === "accept") {
            request.status = "accepted";
            await request.save();

            // notify the sender that their request was accepted — updates their UI immediately
            const senderSocket = await getReceiverSocketId(request.sender._id.toString());
            if (senderSocket) io.to(senderSocket).emit("friendRequestAccepted", request);

            return res.status(200).json(request);
        }

        if (action === "reject") {
            request.status = "rejected";
            await request.save();

            // notify the sender so they can remove the pending state from their UI
            const senderSocket = await getReceiverSocketId(request.sender._id.toString());
            if (senderSocket) io.to(senderSocket).emit("friendRequestRejected", { requestId: request._id });

            return res.status(200).json({ message: "Request rejected" });
        }

        res.status(400).json({ message: "Invalid action" });
    } catch (err) {
        console.error("respondToRequest:", err.message);
        res.status(500).json({ message: "Internal server error" });
    }
};
