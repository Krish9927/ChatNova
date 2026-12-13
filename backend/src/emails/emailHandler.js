import { transporter, MAIL_FROM } from "../lib/nodemailer.js";
import {
  createWelcomeEmailTemplate,
  createOtpEmailTemplate,
  createNewMessageEmailTemplate,
  createFriendRequestEmailTemplate,
} from "./emailTemplates.js";
import { ENV } from "../lib/env.js";

// ─── CORE SEND HELPER ─────────────────────────────────────────────────────────

// All email sending goes through this one function
// Uses Nodemailer with Gmail SMTP (configured via GMAIL_USER and GMAIL_APP_PASSWORD in .env)
// Throws on failure so the caller can decide whether to handle it or ignore it
async function sendEmail({ to, subject, html }) {
  console.log(`[email] Sending to ${to} via Gmail SMTP`);
  try {
    const info = await transporter.sendMail({ from: MAIL_FROM, to, subject, html });
    console.log(`[email] Sent. MessageId: ${info.messageId}`);
  } catch (err) {
    console.error(`[email] FAILED to send to ${to}:`, err.message);
    throw err; // re-throw so callers that care can catch it
  }
}

// ─── WELCOME EMAIL ────────────────────────────────────────────────────────────

// Sent once after the user successfully verifies their email (after signup)
export const sendWelcomeEmail = async (email, name) => {
  await sendEmail({
    to: email,
    subject: "Welcome to ChatNova!",
    html: createWelcomeEmailTemplate(name, ENV.APP_URL),
  });
};

// ─── OTP EMAIL ────────────────────────────────────────────────────────────────

// Used for two purposes — controlled by the "purpose" argument:
//   "verify" → email verification OTP (after signup or on resend)
//   "reset"  → password reset OTP (after forgotPassword)
export const sendOtpEmail = async (email, name, otp, purpose) => {
  const subject = purpose === "verify"
    ? "ChatNova — Your email verification OTP"
    : "ChatNova — Your password reset OTP";

  await sendEmail({
    to: email,
    subject,
    html: createOtpEmailTemplate(name, otp, purpose),
  });
};

// ─── NEW MESSAGE NOTIFICATION ─────────────────────────────────────────────────

// Sent when a user receives a DM or group message and they are offline
// Called from notificationHelper.js (after checking cooldown + opt-in + online status)
export const sendNewMessageNotification = async (email, recipientName, senderName, messagePreview) => {
  await sendEmail({
    to: email,
    subject: `💬 New message from ${senderName} — ChatNova`,
    html: createNewMessageEmailTemplate(recipientName, senderName, messagePreview, ENV.APP_URL),
  });
};

// ─── FRIEND REQUEST NOTIFICATION ─────────────────────────────────────────────

// Sent when someone sends a friend request and the receiver is offline
// Called from notificationHelper.js (after checking cooldown + opt-in + online status)
export const sendFriendRequestNotification = async (email, recipientName, senderName) => {
  await sendEmail({
    to: email,
    subject: `👋 ${senderName} sent you a friend request — ChatNova`,
    html: createFriendRequestEmailTemplate(recipientName, senderName, ENV.APP_URL),
  });
};
