/*
 * nodemailer.js
 * Gmail transporter using OAuth2 — authenticates over HTTPS (port 443).
 * This works on every network including those that block SMTP ports 465/587.
 *
 * Required ENV vars:
 *   GMAIL_USER                — the Gmail address to send from
 *   GMAIL_OAUTH_CLIENT_ID     — from Google Cloud Console → Credentials
 *   GMAIL_OAUTH_CLIENT_SECRET — from Google Cloud Console → Credentials
 *   GMAIL_OAUTH_REFRESH_TOKEN — from developers.google.com/oauthplayground
 */
import nodemailer from "nodemailer";
import { ENV } from "./env.js";

const gmailUser = (ENV.GMAIL_USER || "").trim();
const clientId = (ENV.GMAIL_OAUTH_CLIENT_ID || "").trim();
const clientSecret = (ENV.GMAIL_OAUTH_CLIENT_SECRET || "").trim();
const refreshToken = (ENV.GMAIL_OAUTH_REFRESH_TOKEN || "").trim();

if (!gmailUser || !clientId || !clientSecret || !refreshToken) {
    console.warn("[email] ⚠️  Gmail OAuth2 credentials incomplete — email sending will fail.");
}

export const transporter = nodemailer.createTransport({
    service: "gmail",
    auth: {
        type: "OAuth2",
        user: gmailUser,
        clientId,
        clientSecret,
        refreshToken,
    },
});

export const MAIL_FROM = `ChatNova <${gmailUser}>`;
