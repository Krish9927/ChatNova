import { transporter, MAIL_FROM } from "../lib/nodemailer.js";
import {
  createWelcomeEmailTemplate,
  createOtpEmailTemplate,
  createNewMessageEmailTemplate,
  createFriendRequestEmailTemplate,
} from "./emailTemplates.js";
import { ENV } from "../lib/env.js";

// ─── CORE SEND HELPER ─────────────────────────────────────────────────────────
//
// Sends via Gmail SMTP (nodemailer). Works on all production servers.
// SMTP port 587 may be blocked on some local ISP networks — that is a
// local dev limitation only and does not affect production.

async function sendEmail({ to, subject, html }) {
  console.log(`[email] Sending "${subject}" → ${to}`);
  try {
    const info = await transporter.sendMail({
      from: MAIL_FROM,
      to,
      subject,
      html,
    });
    console.log(`[email] Sent OK. MessageId: ${info.messageId}`);
  } catch (err) {
    console.error(`[email] FAILED to send to ${to}:`, err.message);
    throw err;
  }
}

// ─── WELCOME EMAIL ────────────────────────────────────────────────────────────

export const sendWelcomeEmail = async (email, name) => {
  await sendEmail({
    to: email,
    subject: "Welcome to ChatNova!",
    html: createWelcomeEmailTemplate(name, ENV.APP_URL),
  });
};

// ─── OTP EMAIL ────────────────────────────────────────────────────────────────

// purpose: "verify" → signup email verification
//          "reset"  → forgot password reset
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

export const sendNewMessageNotification = async (email, recipientName, senderName, messagePreview) => {
  await sendEmail({
    to: email,
    subject: `💬 New message from ${senderName} — ChatNova`,
    html: createNewMessageEmailTemplate(recipientName, senderName, messagePreview, ENV.APP_URL),
  });
};

// ─── FRIEND REQUEST NOTIFICATION ─────────────────────────────────────────────

export const sendFriendRequestNotification = async (email, recipientName, senderName) => {
  await sendEmail({
    to: email,
    subject: `👋 ${senderName} sent you a friend request — ChatNova`,
    html: createFriendRequestEmailTemplate(recipientName, senderName, ENV.APP_URL),
  });
};
