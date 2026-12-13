import mongoose from "mongoose";

// Tracks friend relationships between users
// A single document covers the full lifecycle: pending → accepted or rejected
const friendRequestSchema = new mongoose.Schema(
    {
        sender: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
        receiver: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },

        // pending  — request sent, waiting for response
        // accepted — both users are now friends
        // rejected — receiver declined the request
        status: {
            type: String,
            enum: ["pending", "accepted", "rejected"],
            default: "pending",
        },
    },
    { timestamps: true }
);

// compound unique index — prevents the same two users from having duplicate requests
// also prevents A→B and B→A existing at the same time
friendRequestSchema.index({ sender: 1, receiver: 1 }, { unique: true });

const FriendRequest = mongoose.model("FriendRequest", friendRequestSchema);
export default FriendRequest;
