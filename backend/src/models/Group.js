import mongoose from "mongoose";

// Group metadata is stored in MongoDB (name, members list, admin, avatar)
// Group messages are stored separately in PostgreSQL (dm_messages table, group_id column)
const groupSchema = new mongoose.Schema(
    {
        name: { type: String, required: true, trim: true, maxlength: 100 },
        description: { type: String, trim: true, maxlength: 300, default: "" },
        avatar: { type: String, default: "" }, // Cloudinary URL — optional group photo

        // the user who created the group; has admin privileges (add/remove/delete)
        admin: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },

        // array of user IDs — admin is always included as the first member
        members: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],
    },
    { timestamps: true } // updatedAt is used to sort groups by most recent activity
);

const Group = mongoose.model("Group", groupSchema);
export default Group;
