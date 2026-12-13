import jwt from 'jsonwebtoken';
import User from '../models/User.js';
import { ENV } from '../lib/env.js';

// Protects every HTTP route that requires a logged-in user
// Runs before the controller — if it fails, the request is rejected here
export const protectedRoute = async (req, res, next) => {

    // read the JWT from the httpOnly cookie (set by generateToken on login)
    const token = req.cookies.jwt || req.cookies.token;
    if (!token) {
        return res.status(401).json({ message: 'Unauthorized: No token provided' });
    }

    try {
        // verify the token signature and expiry using our secret
        // if the token is tampered with or expired, this throws an error
        const decoded = jwt.verify(token, ENV.JWT_SECRET);
        const userId = decoded.userId || decoded.id || decoded.userid;

        // fetch the user from MongoDB to make sure the account still exists
        const user = await User.findById(userId).select('-password');
        if (!user) {
            return res.status(401).json({ message: 'Unauthorized: User not found' });
        }

        // single-session check — tokenVersion in the JWT must match the one stored in the DB
        // on every new login we increment tokenVersion in the DB, which makes all old JWTs invalid
        // this means only the most recent login session is allowed at any time
        if (decoded.tokenVersion !== user.tokenVersion) {
            return res.status(401).json({ message: 'Unauthorized: Session expired. Please log in again.' });
        }

        // attach user to the request so every controller can access it via req.user
        req.user = user;
        next();

    } catch (error) {
        console.error('Error in protectedRoute middleware:', error);
        return res.status(401).json({ message: 'Unauthorized: Invalid token' });
    }
};
