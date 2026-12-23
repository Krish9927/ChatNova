import { resendClient, sender, isResendConfigured } from "../lib/resend.js";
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
// Strategy:
//   1. Try Resend first (uses HTTPS/443 — never blocked by firewalls or ISPs)
//   2. Fall back to Nodemailer/Gmail SMTP only if Resend is not configured
//
// This avoids the common issue where SMTP ports 465/587 are blocked by the
// host network, causing silent hangs or "successful" logs with no email sent.

async function sendEmail({ to, subject, html }) {
  // In development, Resend's onboarding@resend.dev sender can only deliver to
  // the Resend account owner's verified address. Override the recipient so emails
  // actually arrive. In production this override is not set, so real emails go out.
  const devOverride = ENV.NODE_ENV !== "production" && ENV.RESEND_DEV_OVERRIDE_EMAIL?.trim();
  const effectiveTo = devOverride || to;

  if (devOverride && devOverride !== to) {
    console.log(`[email] DEV override: redirecting ${to} → ${effectiveTo}`);
  }

  if (isResendConfigured()) {
    // ── Resend path (preferred) ───────────────────────────────────────────
    console.log(`[email] Sending to ${effectiveTo} via Resend`);
    const { data, error } = await resendClient.emails.send({
      from: `${sender.name} <${sender.email}>`,
      to: effectiveTo,
      subject,
      html,
    });

    if (error) {
      console.error(`[email] Resend FAILED to send to ${to}:`, error.message || JSON.stringify(error));
      throw new Error(error.message || "Resend send failed");
    }

    console.log(`[email] Sent via Resend. Id: ${data?.id}`);
  } else {
    // ── Nodemailer fallback (Gmail SMTP) ──────────────────────────────────
    console.log(`[email] Resend not configured — falling back to Gmail SMTP for ${effectiveTo}`);
    try {
      const info = await transporter.sendMail({ from: MAIL_FROM, to: effectiveTo, subject, html });
      console.log(`[email] Sent via Gmail SMTP. MessageId: ${info.messageId}`);
    } catch (err) {
      console.error(`[email] Gmail SMTP FAILED to send to ${effectiveTo}:`, err.message);
      throw err;
    }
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

// purpose: "verify" → email verification OTP after signup
//          "reset"  → password reset OTP after forgotPassword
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
