import { sendViaGmailAPI, isGmailAPIConfigured } from "../lib/gmail.js";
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
// Priority:
//   1. Gmail REST API via OAuth2 (HTTPS/443) — works on every network
//   2. Nodemailer Gmail SMTP (port 587) — fallback for environments without OAuth2 configured

async function sendEmail({ to, subject, html }) {
  if (isGmailAPIConfigured()) {
    console.log(`[email] Sending "${subject}" → ${to} via Gmail API`);
    try {
      const msgId = await sendViaGmailAPI({ to, subject, html });
      console.log(`[email] Sent OK. Gmail id: ${msgId}`);
      return;
    } catch (err) {
      console.error(`[email] Gmail API failed: ${err.message} — trying SMTP fallback`);
    }
  }

  // SMTP fallback
  console.log(`[email] Sending "${subject}" → ${to} via Gmail SMTP`);
  try {
    const info = await transporter.sendMail({ from: MAIL_FROM, to, subject, html });
    console.log(`[email] Sent OK. MessageId: ${info.messageId}`);
  } catch (err) {
    console.error(`[email] SMTP failed: ${err.message}`);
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
