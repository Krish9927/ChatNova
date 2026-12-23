import "dotenv/config";

export const ENV = {
    PORT: process.env.PORT || 3000,
    MONGO_URI: process.env.MONGO_URI,
    JWT_SECRET: process.env.JWT_SECRET,
    NODE_ENV: process.env.NODE_ENV,
    RESEND_API_KEY: process.env.RESEND_API_KEY,
    EMAIL_FROM: process.env.EMAIL_FROM,
    EMAIL_FROM_NAME: process.env.EMAIL_FROM_NAME,
    CLIENT_URL: process.env.CLIENT_URL,
    APP_URL: process.env.APP_URL || process.env.CLIENT_URL,
    CLOUDINARY_CLOUD_NAME: process.env.CLOUDINARY_CLOUD_NAME,
    CLOUDINARY_API_KEY: process.env.CLOUDINARY_API_KEY,
    CLOUDINARY_API_SECRET: process.env.CLOUDINARY_API_SECRET,
    ARCJET_KEY: process.env.ARCJET_KEY,
    ARCJET_ENV: process.env.ARCJET_ENV,
    GMAIL_USER: process.env.GMAIL_USER,
    GMAIL_APP_PASSWORD: process.env.GMAIL_APP_PASSWORD,
    GMAIL_OAUTH_CLIENT_ID: process.env.GMAIL_OAUTH_CLIENT_ID,
    GMAIL_OAUTH_CLIENT_SECRET: process.env.GMAIL_OAUTH_CLIENT_SECRET,
    GMAIL_OAUTH_REFRESH_TOKEN: process.env.GMAIL_OAUTH_REFRESH_TOKEN,
    ASSEMBLYAI_API_KEY: process.env.ASSEMBLYAI_API_KEY,
    DATABASE_URL: process.env.DATABASE_URL,
    REDIS_URL: process.env.REDIS_URL,
    SMTP_HOST: process.env.SMTP_HOST,
    SMTP_PORT: process.env.SMTP_PORT,
    SMTP_USER: process.env.SMTP_USER,
    SMTP_PASS: process.env.SMTP_PASS,
    // Dev-only: Resend free tier with onboarding@resend.dev can only deliver to
    // the account owner's address. Set this to redirect all emails in development.
    RESEND_DEV_OVERRIDE_EMAIL: process.env.RESEND_DEV_OVERRIDE_EMAIL,
};

// ── Startup environment check ──────────────────────────────────────────────
// Log which critical variables are missing so Render logs surface problems
// immediately rather than hanging silently.
const REQUIRED = [
    "MONGO_URI",
    "JWT_SECRET",
    "DATABASE_URL",
    "REDIS_URL",
    "CLIENT_URL",
];

const missing = REQUIRED.filter((key) => !process.env[key]);
if (missing.length > 0) {
    console.error("[env] ⚠️  Missing required environment variables:", missing.join(", "));
}

const OPTIONAL_WARN = [
    "GMAIL_USER",
    "GMAIL_APP_PASSWORD",
    "ARCJET_KEY",
    "CLOUDINARY_CLOUD_NAME",
];

const missingOptional = OPTIONAL_WARN.filter((key) => !process.env[key]);
if (missingOptional.length > 0) {
    console.warn("[env] ⚠️  Missing optional environment variables (some features will be degraded):", missingOptional.join(", "));
}



