import jwt from 'jsonwebtoken';
import { ENV } from './env.js';

// Creates a JWT and stores it in an httpOnly cookie on the response
// Called after successful login or email verification
export const generateToken = (userId, res, tokenVersion = 0) => {
    if (!ENV.JWT_SECRET) {
        throw new Error('JWT_SECRET is not defined in environment variables');
    }

    // payload contains userId and tokenVersion
    // tokenVersion lets us invalidate old tokens — if it doesn't match the DB value, the request is rejected
    const token = jwt.sign({ userId, tokenVersion }, ENV.JWT_SECRET, {
        expiresIn: '7d', // token is valid for 7 days
    });

    // store the token in an httpOnly cookie so JavaScript on the frontend cannot read it
    // this protects against XSS attacks stealing the token
    res.cookie('jwt', token, {
        maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days in milliseconds
        httpOnly: true,   // not accessible via document.cookie
        sameSite: 'lax',  // allows cookie on same-site navigations, blocks cross-site CSRF
        secure: ENV.NODE_ENV === 'production', // HTTPS only in production
    });

    return token;
};
