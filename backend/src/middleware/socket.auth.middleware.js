import jwt from "jsonwebtoken";
import User from "../models/User.js";
import { ENV } from "../lib/env.js";

// Runs before every WebSocket connection is accepted
// Same logic as protectedRoute (HTTP) but for Socket.io connections
// If this fails, the socket is rejected and the client never connects
export const socketAuthMiddleware = async (socket, next) => {
  try {
    // the browser automatically sends cookies with the socket handshake request
    // we parse the cookie string manually to extract the JWT value
    const token = socket.handshake.headers.cookie
      ?.split("; ")
      .find((row) => row.startsWith("jwt="))
      ?.split("=")[1];

    if (!token) return next(new Error("Unauthorized - No Token Provided"));

    // verify the token — throws if expired or tampered
    const decoded = jwt.verify(token, ENV.JWT_SECRET);
    if (!decoded) return next(new Error("Unauthorized - Invalid Token"));

    // confirm the user still exists in the database
    const user = await User.findById(decoded.userId).select("-password");
    if (!user) return next(new Error("User not found"));

    // single-session check — same as protectedRoute
    // if this user logged in on another device, tokenVersion will have incremented
    // and this old socket connection will be rejected
    if (decoded.tokenVersion !== user.tokenVersion) {
      return next(new Error("Unauthorized - Session expired. Please log in again."));
    }

    // attach user data to the socket object
    // controllers and event handlers access this via socket.user and socket.userId
    socket.user = user;
    socket.userId = user._id.toString();

    next(); // connection is approved
  } catch (error) {
    next(new Error("Unauthorized - Authentication failed"));
  }
};
