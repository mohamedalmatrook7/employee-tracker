import "server-only";

export type DriveEnv = {
  clientId: string;
  clientSecret: string;
  accountEmail: string;
  encryptionKey: string;
};

/** Returns null if any required env var is missing — callers must then show "Google Drive isn't connected" instead of throwing. */
export function getDriveEnv(): DriveEnv | null {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  const accountEmail = process.env.GOOGLE_DRIVE_ACCOUNT_EMAIL;
  const encryptionKey = process.env.DRIVE_TOKEN_ENCRYPTION_KEY;
  if (!clientId || !clientSecret || !accountEmail || !encryptionKey) {
    return null;
  }
  return { clientId, clientSecret, accountEmail, encryptionKey };
}

// Overridable only so a local test script can point the client at a mock
// Drive server. Never set these in production — they default to the real
// Google endpoints.
export const DRIVE_API_BASE =
  process.env.GOOGLE_DRIVE_API_BASE_URL || "https://www.googleapis.com";
export const DRIVE_UPLOAD_BASE =
  process.env.GOOGLE_DRIVE_UPLOAD_BASE_URL || "https://www.googleapis.com";
export const OAUTH_TOKEN_URL =
  process.env.GOOGLE_OAUTH_TOKEN_URL || "https://oauth2.googleapis.com/token";
export const OAUTH_AUTH_URL =
  process.env.GOOGLE_OAUTH_AUTH_URL ||
  "https://accounts.google.com/o/oauth2/v2/auth";

export const DRIVE_FILE_SCOPE = "https://www.googleapis.com/auth/drive.file";

export const OAUTH_STATE_COOKIE = "gdrive_oauth_state";

export const MAX_UPLOAD_BYTES = 500 * 1024 * 1024; // 500 MB
