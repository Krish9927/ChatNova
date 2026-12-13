import User from "../models/User.js";
import bcrypt from "bcryptjs";
import { generateToken } from "../lib/utils.js";
import { sendWelcomeEmail, sendOtpEmail } from "../emails/emailHandler.js";
import { ENV } from "../lib/env.js";
import cloudinary from "../lib/cloudinary.js";
import { io } from "../lib/socket.js";
import { redisClient } from "../lib/redis.js";

// generates a random 6-digit number as a string e.g. "847291"
const generateOtp = () => String(Math.floor(100000 + Math.random() * 900000));

// OTP is only valid for 10 minutes after it is created
const OTP_TTL = 10 * 60 * 1000;

// ─── SIGNUP ───────────────────────────────────────────────────────────────────
// We do NOT issue a JWT here — the user must verify their email first
// Flow: signup → receive OTP email → verify OTP → get JWT → enter app

export const signup = async (req, res) => {
    const { fullName, email, password } = req.body;
    try {
        // basic input validation
        if (!fullName || !email || !password)
            return res.status(400).json({ message: "All fields are required" });
        if (password.length < 6)
            return res.status(400).json({ message: "Password must be at least 6 characters" });
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
            return res.status(400).json({ message: "Invalid email format" });

        const existingUser = await User.findOne({ email });
        if (existingUser) {
            // if the email is already verified, block re-registration
            if (existingUser.isVerified)
                return res.status(400).json({ message: "Email already exists" });
            // if unverified (e.g. they signed up but never verified), delete and let them retry
            await User.deleteOne({ email });
        }

        // hash the password with bcrypt before storing — never store plain text passwords
        const hashedPassword = await bcrypt.hash(password, await bcrypt.genSalt(10));
        const otp = generateOtp();

        // save the user as unverified with the OTP and its expiry time
        const newUser = new User({
            username: fullName,
            email,
            password: hashedPassword,
            isVerified: false,
            verifyOtp: otp,
            verifyOtpExpiry: new Date(Date.now() + OTP_TTL),
        });
        await newUser.save();

        // send the OTP email fire-and-forget — we don't await it
        // this means a slow SMTP server won't delay the HTTP response
        sendOtpEmail(email, fullName, otp, "verify").catch((err) => {
            console.error("[signup] OTP email failed:", err.message);
        });

        // tell the frontend to show the OTP verification screen
        res.status(201).json({
            message: "OTP sent to your email. Please verify to continue.",
            needsVerification: true,
            email,
        });
    } catch (error) {
        console.error("Error in signup:", error);
        res.status(500).json({ message: "Internal server error" });
    }
};

// ─── VERIFY EMAIL OTP ─────────────────────────────────────────────────────────
// Step 2 of signup — user enters the 6-digit code from their email
// On success: mark account verified, issue JWT, send welcome email

export const verifyEmailOtp = async (req, res) => {
    const { email, otp } = req.body;
    try {
        if (!email || !otp)
            return res.status(400).json({ message: "Email and OTP are required" });

        const user = await User.findOne({ email });
        if (!user) return res.status(404).json({ message: "User not found" });
        if (user.isVerified) return res.status(400).json({ message: "Email already verified" });

        // check the OTP matches what we stored
        if (user.verifyOtp !== otp)
            return res.status(400).json({ message: "Invalid OTP" });

        // check the OTP hasn't expired (10 minute window)
        if (new Date() > user.verifyOtpExpiry)
            return res.status(400).json({ message: "OTP expired. Request a new one." });

        // mark the account as verified and clear the OTP fields
        user.isVerified = true;
        user.verifyOtp = undefined;
        user.verifyOtpExpiry = undefined;

        // increment tokenVersion so any old token (e.g. from a previous partial session) is invalidated
        user.tokenVersion = (user.tokenVersion ?? 0) + 1;
        await user.save();

        // if this user had an old socket session open (e.g. another tab), force it to log out
        try {
            const oldSocketId = await redisClient.get(`user:online:${user._id}`);
            if (oldSocketId) io.to(oldSocketId).emit("force_logout", { reason: "Logged in from another device" });
        } catch (e) {
            console.error("[single-session] verifyEmailOtp kick failed:", e);
        }

        // issue JWT cookie — user is now fully authenticated
        generateToken(user._id, res, user.tokenVersion);

        // send welcome email (fire-and-forget)
        sendWelcomeEmail(user.email, user.username).catch(console.error);

        res.status(200).json({
            _id: user._id,
            fullName: user.username,
            email: user.email,
            profilePic: user.profilePic,
            isVerified: true,
            emailNotifications: user.emailNotifications,
        });
    } catch (error) {
        console.error("Error in verifyEmailOtp:", error);
        res.status(500).json({ message: "Internal server error" });
    }
};

// ─── RESEND VERIFY OTP ────────────────────────────────────────────────────────
// Called when the user clicks "Resend OTP" on the verification screen
// Generates a fresh OTP and overwrites the old one in the database

export const resendVerifyOtp = async (req, res) => {
    const { email } = req.body;
    try {
        const user = await User.findOne({ email });
        if (!user) return res.status(404).json({ message: "User not found" });
        if (user.isVerified) return res.status(400).json({ message: "Email already verified" });

        // replace old OTP with a new one and reset the 10-minute timer
        const otp = generateOtp();
        user.verifyOtp = otp;
        user.verifyOtpExpiry = new Date(Date.now() + OTP_TTL);
        await user.save();

        sendOtpEmail(email, user.username, otp, "verify").catch((err) => {
            console.error("[resendVerifyOtp] OTP email failed:", err.message);
        });

        res.status(200).json({ message: "OTP resent successfully" });
    } catch (error) {
        console.error("Error in resendVerifyOtp:", error);
        res.status(500).json({ message: "Internal server error" });
    }
};

// ─── FORGOT PASSWORD ──────────────────────────────────────────────────────────
// 3-step flow:  forgotPassword → verifyResetOtp → resetPassword

// Step 1: user provides their email, we send a reset OTP
export const forgotPassword = async (req, res) => {
    const { email } = req.body;
    try {
        if (!email) return res.status(400).json({ message: "Email is required" });

        const user = await User.findOne({ email });

        // always return 200 even if the email doesn't exist
        // this prevents attackers from probing which emails are registered
        if (!user) return res.status(200).json({ message: "If that email exists, an OTP has been sent." });

        const otp = generateOtp();
        user.resetOtp = otp;
        user.resetOtpExpiry = new Date(Date.now() + OTP_TTL);
        await user.save();

        sendOtpEmail(email, user.username, otp, "reset").catch((err) => {
            console.error("[forgotPassword] OTP email failed:", err.message);
        });

        res.status(200).json({ message: "If that email exists, an OTP has been sent." });
    } catch (error) {
        console.error("Error in forgotPassword:", error);
        res.status(500).json({ message: "Internal server error" });
    }
};

// Step 2: user enters the OTP from their email — we verify it is correct and not expired
// We don't clear the OTP here yet — it's needed again in step 3 to prevent skipping step 2
export const verifyResetOtp = async (req, res) => {
    const { email, otp } = req.body;
    try {
        if (!email || !otp)
            return res.status(400).json({ message: "Email and OTP are required" });

        const user = await User.findOne({ email });
        if (!user) return res.status(404).json({ message: "User not found" });

        if (user.resetOtp !== otp)
            return res.status(400).json({ message: "Invalid OTP" });
        if (new Date() > user.resetOtpExpiry)
            return res.status(400).json({ message: "OTP expired. Request a new one." });

        res.status(200).json({ message: "OTP verified", email });
    } catch (error) {
        console.error("Error in verifyResetOtp:", error);
        res.status(500).json({ message: "Internal server error" });
    }
};

// Step 3: user sets a new password — OTP is re-validated to prevent skipping step 2
export const resetPassword = async (req, res) => {
    const { email, otp, password } = req.body;
    try {
        if (!email || !otp || !password)
            return res.status(400).json({ message: "All fields are required" });
        if (password.length < 6)
            return res.status(400).json({ message: "Password must be at least 6 characters" });

        const user = await User.findOne({ email });
        if (!user) return res.status(404).json({ message: "User not found" });

        // re-check OTP so the password cannot be changed without completing step 2
        if (user.resetOtp !== otp)
            return res.status(400).json({ message: "Invalid OTP" });
        if (new Date() > user.resetOtpExpiry)
            return res.status(400).json({ message: "OTP expired. Request a new one." });

        // hash the new password and clear the reset OTP fields
        user.password = await bcrypt.hash(password, await bcrypt.genSalt(10));
        user.resetOtp = undefined;
        user.resetOtpExpiry = undefined;
        await user.save();

        res.status(200).json({ message: "Password reset successfully. You can now log in." });
    } catch (error) {
        console.error("Error in resetPassword:", error);
        res.status(500).json({ message: "Internal server error" });
    }
};

// ─── LOGIN ────────────────────────────────────────────────────────────────────

export const login = async (req, res) => {
    const { email, password } = req.body;
    try {
        if (!email || !password)
            return res.status(400).json({ message: "All fields are required" });

        const user = await User.findOne({ email });
        // return the same error for wrong email or wrong password — don't reveal which one
        if (!user) return res.status(400).json({ message: "Invalid credentials" });

        // bcrypt.compare hashes the input and compares with the stored hash
        const isMatch = await bcrypt.compare(password, user.password);
        if (!isMatch) return res.status(400).json({ message: "Invalid credentials" });

        if (!user.isVerified) {
            // account exists but email was never verified — send a fresh OTP and redirect
            const otp = generateOtp();
            user.verifyOtp = otp;
            user.verifyOtpExpiry = new Date(Date.now() + OTP_TTL);
            await user.save();
            await sendOtpEmail(user.email, user.username, otp, "verify").catch(console.error);
            return res.status(403).json({
                message: "Email not verified. A new OTP has been sent.",
                needsVerification: true,
                email: user.email,
            });
        }

        // increment tokenVersion — this invalidates all previously issued JWTs for this user
        // any other device or tab that was logged in will now get a 401 on their next request
        user.tokenVersion = (user.tokenVersion ?? 0) + 1;
        await user.save();

        // if the user had a socket connection open on another device, force it to disconnect
        try {
            const oldSocketId = await redisClient.get(`user:online:${user._id}`);
            if (oldSocketId) io.to(oldSocketId).emit("force_logout", { reason: "Logged in from another device" });
        } catch (e) {
            console.error("[single-session] login kick failed:", e);
        }

        // set the JWT cookie and return user data to the frontend
        generateToken(user._id, res, user.tokenVersion);
        res.status(200).json({
            _id: user._id,
            fullName: user.username,
            email: user.email,
            profilePic: user.profilePic,
            isVerified: user.isVerified,
            emailNotifications: user.emailNotifications,
        });
    } catch (error) {
        console.error("Error in login:", error);
        res.status(500).json({ message: "Internal server error" });
    }
};

// ─── LOGOUT ───────────────────────────────────────────────────────────────────
// clears the JWT cookie — the browser will no longer send it with requests

export const logout = (_, res) => {
    res.clearCookie("jwt", { httpOnly: true, sameSite: "lax", secure: ENV.NODE_ENV === "production" });
    res.status(200).json({ message: "Logged out successfully" });
};

// ─── UPDATE PROFILE ───────────────────────────────────────────────────────────
// allows the user to change their profile picture or toggle email notifications

export const updateProfile = async (req, res) => {
    const { profilePic, emailNotifications } = req.body;
    try {
        const userId = req.user._id;
        const updateData = {};

        if (profilePic) {
            // upload the base64 image to Cloudinary
            // public_id is fixed per user so it overwrites the old photo instead of creating duplicates
            const uploadResult = await cloudinary.uploader.upload(profilePic, {
                folder: "chatnova/profile_pics",
                public_id: `profile_${userId}`,
                overwrite: true,
                resource_type: "image",
            });
            updateData.profilePic = uploadResult.secure_url; // store the hosted URL
        }

        if (emailNotifications !== undefined) {
            // user toggled the email notification setting in their profile settings
            updateData.emailNotifications = emailNotifications;
        }

        const updatedUser = await User.findByIdAndUpdate(
            userId,
            updateData,
            { new: true, select: "-password -__v" } // return updated doc, exclude sensitive fields
        );
        if (!updatedUser) return res.status(404).json({ message: "User not found" });

        res.status(200).json({
            _id: updatedUser._id,
            fullName: updatedUser.username,
            email: updatedUser.email,
            profilePic: updatedUser.profilePic,
            isVerified: updatedUser.isVerified,
            emailNotifications: updatedUser.emailNotifications,
        });
    } catch (error) {
        console.error("Error in updateProfile:", error);
        res.status(500).json({ message: "Internal server error" });
    }
};
