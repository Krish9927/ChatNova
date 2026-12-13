import User from "../models/User.js";
import { getReceiverSocketId } from "./socket.js";
import { redisClient } from "./redis.js";
import {
  sendNewMessageNotification,
  sendFriendRequestNotification,
} from "../emails/emailHandler.js";

// How long to wait before sending another email to the same user (5 minutes)
// Prevents spamming someone who gets many messages in a row
const COOLDOWN_SECONDS = 300;

// ─── HELPERS ──────────────────────────────────────────────────────────────────

// Checks all 4 conditions before we send an email notification:
// 1. User exists in the database
// 2. User has email notifications turned ON
// 3. User is currently OFFLINE (no active socket = not in the app right now)
// 4. We haven't emailed them in the last 5 minutes (cooldown check in Redis)
// Returns the user document if all checks pass, null if we should skip the email
async function getNotifiableUser(userId) {
  const user = await User.findById(userId).select("email username emailNotifications");
  if (!user) return null;

  // user opted out of email notifications
  if (user.emailNotifications === false) return null;

  // user is currently online — they can see the message in real time, no email needed
  const socketId = await getReceiverSocketId(userId.toString());
  if (socketId) return null;

  // cooldown active — we already emailed them recently, skip to avoid spam
  const cooldownKey = `email:cooldown:${userId}`;
  const existing = await redisClient.get(cooldownKey);
  if (existing) return null;

  return user;
}

// Sets a Redis key that expires after 5 minutes to enforce the cooldown
async function setCooldown(userId) {
  try {
    await redisClient.set(`email:cooldown:${userId}`, "1", { EX: COOLDOWN_SECONDS });
  } catch (err) {
    console.error("[notify] Failed to set cooldown:", err.message);
  }
}

// ─── PUBLIC FUNCTIONS ─────────────────────────────────────────────────────────

// Called after every DM or group message is saved
// Only sends an email if the receiver is offline and passes all 4 checks above
// Fire-and-forget — a failure here never blocks the API response
export async function sendMessageEmailIfNeeded(receiverId, senderId, messagePreview) {
  try {
    const receiver = await getNotifiableUser(receiverId);
    if (!receiver) return; // skip — online, opted out, or on cooldown

    // get the sender's name to show in the email subject
    const sender = await User.findById(senderId).select("username");
    const senderName = sender?.username || "Someone";

    await sendNewMessageNotification(
      receiver.email,
      receiver.username,
      senderName,
      messagePreview || "📎 Attachment"
    );

    await setCooldown(receiverId); // start the 5-minute cooldown
    console.log(`[notify] Message email sent to ${receiver.email}`);
  } catch (err) {
    // never throw — this is always called fire-and-forget
    console.error(`[notify] sendMessageEmailIfNeeded failed:`, err.message);
  }
}

// Called when a friend request is sent
// Same logic — only emails the receiver if they are offline and not on cooldown
export async function sendFriendRequestEmailIfNeeded(receiverId, senderId) {
  try {
    const receiver = await getNotifiableUser(receiverId);
    if (!receiver) return;

    const sender = await User.findById(senderId).select("username");
    const senderName = sender?.username || "Someone";

    await sendFriendRequestNotification(
      receiver.email,
      receiver.username,
      senderName
    );

    await setCooldown(receiverId);
    console.log(`[notify] Friend request email sent to ${receiver.email}`);
  } catch (err) {
    console.error(`[notify] sendFriendRequestEmailIfNeeded failed:`, err.message);
  }
}
