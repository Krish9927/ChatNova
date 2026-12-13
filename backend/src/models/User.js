import mongoose from "mongoose";

// User is stored in MongoDB
// Every user who signs up gets a document here
const userSchema = new mongoose.Schema({

    username: { type: String, required: true, unique: true },
    email: { type: String, required: true, unique: true },
    password: { type: String, required: true, minlength: 6 }, // stored as bcrypt hash

    profilePic: { type: String, default: "" }, // Cloudinary URL

    // ── Email Verification ──────────────────────────────────────────────────
    // After signup, user is unverified until they enter the OTP we emailed them
    isVerified: { type: Boolean, default: false },
    verifyOtp: { type: String },   // the 6-digit code
    verifyOtpExpiry: { type: Date },     // code expires after 10 minutes

    // ── Password Reset ──────────────────────────────────────────────────────
    // Same OTP pattern used for forgot-password flow
    resetOtp: { type: String },
    resetOtpExpiry: { type: Date },

    // ── Email Notification Preference ───────────────────────────────────────
    // User can opt out — if false, we never send message/friend-request emails
    emailNotifications: { type: Boolean, default: true },

    // ── Single-Session Enforcement ──────────────────────────────────────────
    // Incremented on every new login — any JWT with an older version is rejected
    // This forces the previous session (other device/tab) to log out automatically
    tokenVersion: { type: Number, default: 0 },

}, { timestamps: true }); // adds createdAt and updatedAt automatically

const User = mongoose.model("User", userSchema);
export default User;
