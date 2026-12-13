import Group from "../models/Group.js";
import pool from "../lib/pg.js";
import cloudinary from "../lib/cloudinary.js";
import { io, getReceiverSocketId } from "../lib/socket.js";
import { sendMessageEmailIfNeeded } from "../lib/notificationHelper.js";

// ─── HELPER ───────────────────────────────────────────────────────────────────

// Group messages are stored in PostgreSQL (dm_messages table, group_id column)
// but group metadata (name, members, admin) lives in MongoDB (Group model)
// this function maps a PostgreSQL row to the shape the frontend expects
function rowToGroupMessage(row, senderUser = null) {
    return {
        _id: row.id,
        // if we fetched the sender profile from MongoDB, attach the full object
        // otherwise fall back to just the ID so the frontend doesn't break
        senderId: senderUser || { _id: row.sender_id },
        groupId: row.group_id,
        text: row.text,
        image: row.image,
        audio: row.audio,
        sticker: row.sticker,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
    };
}

// ─── CREATE GROUP ─────────────────────────────────────────────────────────────

// Creates a new group, saves it to MongoDB, then notifies all members via socket
export const createGroup = async (req, res) => {
    try {
        const { name, description, memberIds } = req.body;
        const adminId = req.user._id;

        if (!name?.trim()) return res.status(400).json({ message: "Group name is required" });

        // use a Set to remove any duplicate IDs, and always include the creator as a member
        const uniqueMembers = [...new Set([adminId.toString(), ...(memberIds || [])])];

        const group = new Group({
            name: name.trim(),
            description: description?.trim() || "",
            admin: adminId,
            members: uniqueMembers,
        });
        await group.save();

        // populate member and admin profiles so the frontend can show names and avatars
        const populated = await Group.findById(group._id)
            .populate("members", "-password")
            .populate("admin", "-password");

        // notify every member in real time so the group appears in their sidebar immediately
        await Promise.all(
            uniqueMembers.map(async (memberId) => {
                const socketId = await getReceiverSocketId(memberId);
                if (socketId) io.to(socketId).emit("groupCreated", populated);
            })
        );

        res.status(201).json(populated);
    } catch (err) {
        console.error("createGroup error:", err.message);
        res.status(500).json({ message: "Internal server error" });
    }
};

// ─── GET MY GROUPS ────────────────────────────────────────────────────────────

// Returns all groups the logged-in user belongs to, sorted by most recently active
export const getMyGroups = async (req, res) => {
    try {
        const groups = await Group.find({ members: req.user._id })
            .populate("members", "-password")
            .populate("admin", "-password")
            .sort({ updatedAt: -1 }); // most recently updated group appears first
        res.status(200).json(groups);
    } catch (err) {
        res.status(500).json({ message: "Internal server error" });
    }
};

// ─── GET SINGLE GROUP ─────────────────────────────────────────────────────────

// Returns one group's details — only accessible to members of that group
export const getGroup = async (req, res) => {
    try {
        const group = await Group.findById(req.params.id)
            .populate("members", "-password")
            .populate("admin", "-password");
        if (!group) return res.status(404).json({ message: "Group not found" });

        // security check — non-members cannot view group info
        const isMember = group.members.some((m) => m._id.toString() === req.user._id.toString());
        if (!isMember) return res.status(403).json({ message: "Not a member" });

        res.status(200).json(group);
    } catch (err) {
        res.status(500).json({ message: "Internal server error" });
    }
};

// ─── UPDATE GROUP ─────────────────────────────────────────────────────────────

// Allows the admin to update the group name, description, or avatar
// Notifies all members in real time after saving
export const updateGroup = async (req, res) => {
    try {
        const group = await Group.findById(req.params.id);
        if (!group) return res.status(404).json({ message: "Group not found" });

        // only the admin can make changes
        if (group.admin.toString() !== req.user._id.toString())
            return res.status(403).json({ message: "Only admin can update group" });

        const { name, description, avatar } = req.body;
        if (name) group.name = name.trim();
        if (description !== undefined) group.description = description.trim();
        if (avatar) {
            // upload new group avatar to Cloudinary
            const upload = await cloudinary.uploader.upload(avatar);
            group.avatar = upload.secure_url;
        }
        await group.save();

        const populated = await Group.findById(group._id)
            .populate("members", "-password")
            .populate("admin", "-password");

        // push updated group data to all members so their UI reflects the change instantly
        await Promise.all(
            group.members.map(async (memberId) => {
                const socketId = await getReceiverSocketId(memberId.toString());
                if (socketId) io.to(socketId).emit("groupUpdated", populated);
            })
        );

        res.status(200).json(populated);
    } catch (err) {
        res.status(500).json({ message: "Internal server error" });
    }
};

// ─── ADD MEMBERS ──────────────────────────────────────────────────────────────

// Admin-only — adds new users to an existing group
export const addMembers = async (req, res) => {
    try {
        const group = await Group.findById(req.params.id);
        if (!group) return res.status(404).json({ message: "Group not found" });
        if (group.admin.toString() !== req.user._id.toString())
            return res.status(403).json({ message: "Only admin can add members" });

        const { memberIds } = req.body;
        if (!memberIds?.length) return res.status(400).json({ message: "memberIds required" });

        // filter to only add users who are not already in the group
        const newMembers = memberIds.filter(
            (id) => !group.members.map((m) => m.toString()).includes(id)
        );
        group.members.push(...newMembers);
        await group.save();

        const populated = await Group.findById(group._id)
            .populate("members", "-password")
            .populate("admin", "-password");

        // notify all members (including newly added) so their sidebar updates
        await Promise.all(
            group.members.map(async (memberId) => {
                const socketId = await getReceiverSocketId(memberId.toString());
                if (socketId) io.to(socketId).emit("groupUpdated", populated);
            })
        );

        res.status(200).json(populated);
    } catch (err) {
        res.status(500).json({ message: "Internal server error" });
    }
};

// ─── REMOVE MEMBER ────────────────────────────────────────────────────────────

// Admin can remove anyone; a regular member can only remove themselves (leave group)
// If the admin leaves, the next member in the list is automatically promoted to admin
export const removeMember = async (req, res) => {
    try {
        const group = await Group.findById(req.params.id);
        if (!group) return res.status(404).json({ message: "Group not found" });

        const { memberId } = req.body;
        const isAdmin = group.admin.toString() === req.user._id.toString();
        const isSelf = memberId === req.user._id.toString();

        // only allow if the requester is an admin OR they are removing themselves
        if (!isAdmin && !isSelf) return res.status(403).json({ message: "Not allowed" });

        group.members = group.members.filter((m) => m.toString() !== memberId);

        // if the admin removed themselves and there are still members, promote the next one
        if (isAdmin && isSelf && group.members.length > 0) {
            group.admin = group.members[0];
        }
        await group.save();

        const populated = await Group.findById(group._id)
            .populate("members", "-password")
            .populate("admin", "-password");

        // tell the removed user to leave the group on their frontend
        const removedSocket = await getReceiverSocketId(memberId);
        if (removedSocket) io.to(removedSocket).emit("removedFromGroup", { groupId: group._id });

        // tell remaining members the group membership has changed
        await Promise.all(
            group.members.map(async (m) => {
                const socketId = await getReceiverSocketId(m.toString());
                if (socketId) io.to(socketId).emit("groupUpdated", populated);
            })
        );

        res.status(200).json(populated);
    } catch (err) {
        res.status(500).json({ message: "Internal server error" });
    }
};

// ─── DELETE GROUP ─────────────────────────────────────────────────────────────

// Admin-only — notifies all members, then deletes messages from PostgreSQL and the group from MongoDB
export const deleteGroup = async (req, res) => {
    try {
        const group = await Group.findById(req.params.id);
        if (!group) return res.status(404).json({ message: "Group not found" });
        if (group.admin.toString() !== req.user._id.toString())
            return res.status(403).json({ message: "Only admin can delete group" });

        // notify all members BEFORE deleting so they can clear the group from their UI
        await Promise.all(
            group.members.map(async (memberId) => {
                const socketId = await getReceiverSocketId(memberId.toString());
                if (socketId) io.to(socketId).emit("groupDeleted", { groupId: group._id });
            })
        );

        // delete all messages for this group from PostgreSQL
        await pool.query(`DELETE FROM dm_messages WHERE group_id = $1`, [group._id.toString()]);
        // delete the group document from MongoDB
        await Group.findByIdAndDelete(group._id);

        res.status(200).json({ message: "Group deleted" });
    } catch (err) {
        res.status(500).json({ message: "Internal server error" });
    }
};

// ─── GET GROUP MESSAGES ───────────────────────────────────────────────────────

// Loads messages for a group — same cursor-based pagination as DMs (30 per page)
// ?before=<ISO timestamp> to load older messages when user scrolls up
export const getGroupMessages = async (req, res) => {
    try {
        const group = await Group.findById(req.params.id);
        if (!group) return res.status(404).json({ message: "Group not found" });

        const isMember = group.members.some((m) => m.toString() === req.user._id.toString());
        if (!isMember) return res.status(403).json({ message: "Not a member" });

        const { before } = req.query;
        const LIMIT = 30;
        let rows;

        if (before) {
            // load 30 messages older than the cursor, flip to ASC for display
            ({ rows } = await pool.query(
                `SELECT * FROM (
                   SELECT * FROM dm_messages
                   WHERE group_id = $1 AND created_at < $2
                   ORDER BY created_at DESC LIMIT $3
                 ) sub ORDER BY created_at ASC`,
                [req.params.id, before, LIMIT]
            ));
        } else {
            // first load — latest 30 messages flipped to ASC
            ({ rows } = await pool.query(
                `SELECT * FROM (
                   SELECT * FROM dm_messages
                   WHERE group_id = $1
                   ORDER BY created_at DESC LIMIT $2
                 ) sub ORDER BY created_at ASC`,
                [req.params.id, LIMIT]
            ));
        }

        // messages are in PostgreSQL but sender profiles are in MongoDB
        // batch-fetch all unique senders and build a lookup map to avoid N+1 queries
        const User = (await import("../models/User.js")).default;
        const senderIds = [...new Set(rows.map((r) => r.sender_id))];
        const senders = await User.find({ _id: { $in: senderIds } }).select("username profilePic");
        const senderMap = Object.fromEntries(senders.map((s) => [s._id.toString(), s]));

        const nextCursor = rows.length === LIMIT ? rows[0].created_at : null;

        res.status(200).json({
            messages: rows.map((r) => rowToGroupMessage(r, senderMap[r.sender_id])),
            nextCursor,
        });
    } catch (err) {
        console.error("getGroupMessages error:", err.message);
        res.status(500).json({ message: "Internal server error" });
    }
};

// ─── SEND GROUP MESSAGE ───────────────────────────────────────────────────────

// Saves the message to PostgreSQL then emits it to all other members via socket
// Members who are offline receive an email notification instead
export const sendGroupMessage = async (req, res) => {
    try {
        const { text, image, sticker } = req.body;
        const groupId = req.params.id;
        const senderId = req.user._id.toString();

        const group = await Group.findById(groupId);
        if (!group) return res.status(404).json({ message: "Group not found" });

        const isMember = group.members.some((m) => m.toString() === senderId);
        if (!isMember) return res.status(403).json({ message: "Not a member" });

        if (!text && !image && !sticker)
            return res.status(400).json({ message: "Text, image, or sticker required" });

        let imageUrl;
        if (image) {
            const upload = await cloudinary.uploader.upload(image);
            imageUrl = upload.secure_url;
        }

        const { rows } = await pool.query(
            `INSERT INTO dm_messages (sender_id, group_id, text, image, sticker)
             VALUES ($1, $2, $3, $4, $5) RETURNING *`,
            [senderId, groupId, text || null, imageUrl || null, sticker || null]
        );

        // fetch sender profile from MongoDB for the populated response shape
        const User = (await import("../models/User.js")).default;
        const sender = await User.findById(senderId).select("username profilePic");
        const populated = rowToGroupMessage(rows[0], sender);

        // deliver to every other member — online via socket, offline via email
        await Promise.all(
            group.members
                .filter((m) => m.toString() !== senderId) // skip the sender
                .map(async (memberId) => {
                    const socketId = await getReceiverSocketId(memberId.toString());
                    if (socketId) {
                        io.to(socketId).emit("newGroupMessage", populated);
                    } else {
                        // member is offline — email them (fire-and-forget)
                        sendMessageEmailIfNeeded(
                            memberId.toString(),
                            senderId,
                            `[Group: ${group.name}] ${text || "📷 Image"}`
                        ).catch(() => { });
                    }
                })
        );

        res.status(201).json(populated);
    } catch (err) {
        console.error("sendGroupMessage error:", err.message);
        res.status(500).json({ message: "Internal server error" });
    }
};

// ─── SEND GROUP AUDIO MESSAGE ─────────────────────────────────────────────────

// Same flow as sendGroupMessage but the payload is a binary audio file (via multer)
// We stream the buffer to Cloudinary, store the URL, then broadcast to the group
export const sendGroupAudioMessage = async (req, res) => {
    try {
        if (!req.file) return res.status(400).json({ message: "Audio file required" });

        const groupId = req.params.id;
        const senderId = req.user._id.toString();

        const group = await Group.findById(groupId);
        if (!group) return res.status(404).json({ message: "Group not found" });

        const isMember = group.members.some((m) => m.toString() === senderId);
        if (!isMember) return res.status(403).json({ message: "Not a member" });

        // stream the audio buffer to Cloudinary (resource_type "video" is required for audio)
        const { default: streamifier } = await import("streamifier");
        const audioUrl = await new Promise((resolve, reject) => {
            const stream = cloudinary.uploader.upload_stream(
                { resource_type: "video", folder: "chat_audio" },
                (err, result) => (err ? reject(err) : resolve(result.secure_url))
            );
            streamifier.createReadStream(req.file.buffer).pipe(stream);
        });

        const { rows } = await pool.query(
            `INSERT INTO dm_messages (sender_id, group_id, audio)
             VALUES ($1, $2, $3) RETURNING *`,
            [senderId, groupId, audioUrl]
        );

        const User = (await import("../models/User.js")).default;
        const sender = await User.findById(senderId).select("username profilePic");
        const populated = rowToGroupMessage(rows[0], sender);

        // same delivery logic — socket for online, email for offline
        await Promise.all(
            group.members
                .filter((m) => m.toString() !== senderId)
                .map(async (memberId) => {
                    const socketId = await getReceiverSocketId(memberId.toString());
                    if (socketId) {
                        io.to(socketId).emit("newGroupMessage", populated);
                    } else {
                        sendMessageEmailIfNeeded(
                            memberId.toString(),
                            senderId,
                            `[Group: ${group.name}] 🎵 Audio message`
                        ).catch(() => { });
                    }
                })
        );

        res.status(201).json(populated);
    } catch (err) {
        console.error("sendGroupAudioMessage error:", err.message);
        res.status(500).json({ message: "Internal server error" });
    }
};
