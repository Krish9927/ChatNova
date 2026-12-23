/*
 * nodemailer.js
 * Creates and exports a Nodemailer transporter for Gmail SMTP.
 *
 * Uses explicit host/port (smtp.gmail.com:587 STARTTLS) instead of the
 * service:"gmail" shorthand — more reliable on production servers.
 *
 * ENV vars required: GMAIL_USER, GMAIL_APP_PASSWORD
 * Get an App Password (not your real password) at:
 *   myaccount.google.com → Security → 2-Step Verification → App Passwords
 *
 * NOTE: SMTP port 587 may be blocked on some local ISP networks.
 *       The app works fully on Render/production where ports are open.
 */
import nodemailer from "nodemailer";
import { ENV } from "./env.js";

// Trim credentials — Gmail App Passwords are often copied with spaces
// (e.g. "abcd efgh ijkl mnop") which silently break SMTP auth.
const gmailUser = (ENV.GMAIL_USER || "").trim();
const gmailPass = (ENV.GMAIL_APP_PASSWORD || "").replace(/\s+/g, "");

if (!gmailUser || !gmailPass) {
    console.warn("[email] ⚠️  GMAIL_USER or GMAIL_APP_PASSWORD not set — email sending will fail.");
}

export const transporter = nodemailer.createTransport({
    host: "smtp.gmail.com",
    port: 587,
    secure: false,          // false = STARTTLS (upgrades to TLS after connection)
    auth: {
        user: gmailUser,
        pass: gmailPass,
    },
    connectionTimeout: 10000,  // 10s — fail fast instead of hanging
    socketTimeout: 10000,
    tls: {
        rejectUnauthorized: true,
    },
});

export const MAIL_FROM = `ChatNova <${gmailUser}>`;
