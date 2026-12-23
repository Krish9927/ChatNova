/*
 * gmail.js
 * Sends emails via the Gmail REST API (HTTPS/443).
 * This works on all networks — no SMTP ports needed.
 *
 * Required ENV vars:
 *   GMAIL_USER                — Gmail address to send from
 *   GMAIL_OAUTH_CLIENT_ID     — Google Cloud Console → Credentials
 *   GMAIL_OAUTH_CLIENT_SECRET — Google Cloud Console → Credentials
 *   GMAIL_OAUTH_REFRESH_TOKEN — from developers.google.com/oauthplayground
 */
import { ENV } from "./env.js";

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const SEND_URL  = "https://gmail.googleapis.com/gmail/v1/users/me/messages/send";

// Cache the access token so we don't re-fetch it on every email
let cachedToken = null;
let tokenExpiry = 0;

async function getAccessToken() {
    // Reuse token if it has more than 60 seconds left
    if (cachedToken && Date.now() < tokenExpiry - 60_000) return cachedToken;

    const res = await fetch(TOKEN_URL, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
            client_id:     (ENV.GMAIL_OAUTH_CLIENT_ID     || "").trim(),
            client_secret: (ENV.GMAIL_OAUTH_CLIENT_SECRET || "").trim(),
            refresh_token: (ENV.GMAIL_OAUTH_REFRESH_TOKEN || "").trim(),
            grant_type:    "refresh_token",
        }),
    });

    const data = await res.json();
    if (data.error) throw new Error(`OAuth2 token error: ${data.error} — ${data.error_description}`);

    cachedToken = data.access_token;
    tokenExpiry = Date.now() + (data.expires_in || 3600) * 1000;
    return cachedToken;
}

/**
 * Send an email via the Gmail REST API.
 * @param {{ to: string, subject: string, html: string }} opts
 */
export async function sendViaGmailAPI({ to, subject, html }) {
    const user = (ENV.GMAIL_USER || "").trim();
    if (!user) throw new Error("GMAIL_USER not configured");

    const accessToken = await getAccessToken();

    // Build a minimal RFC 2822 message and base64url-encode it
    const rawMessage = [
        `From: ChatNova <${user}>`,
        `To: ${to}`,
        `Subject: ${subject}`,
        `MIME-Version: 1.0`,
        `Content-Type: text/html; charset=utf-8`,
        ``,
        html,
    ].join("\r\n");

    const encoded = Buffer.from(rawMessage).toString("base64url");

    const res = await fetch(SEND_URL, {
        method: "POST",
        headers: {
            Authorization: `Bearer ${accessToken}`,
            "Content-Type": "application/json",
        },
        body: JSON.stringify({ raw: encoded }),
    });

    const result = await res.json();
    if (result.error) {
        throw new Error(`Gmail API send error ${result.error.code}: ${result.error.message}`);
    }

    return result.id; // Gmail message ID
}

export function isGmailAPIConfigured() {
    return !!(
        ENV.GMAIL_USER &&
        ENV.GMAIL_OAUTH_CLIENT_ID &&
        ENV.GMAIL_OAUTH_CLIENT_SECRET &&
        ENV.GMAIL_OAUTH_REFRESH_TOKEN
    );
}
