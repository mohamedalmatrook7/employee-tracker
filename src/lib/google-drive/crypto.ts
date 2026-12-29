import "server-only";
import crypto from "node:crypto";

function keyBuffer(encryptionKey: string): Buffer {
  const buf = Buffer.from(encryptionKey, "base64");
  if (buf.length !== 32) {
    throw new Error(
      "DRIVE_TOKEN_ENCRYPTION_KEY must decode to exactly 32 bytes (base64)."
    );
  }
  return buf;
}

/** AES-256-GCM encrypt. Output: "<iv>.<tag>.<ciphertext>", each base64. */
export function encryptToken(plaintext: string, encryptionKey: string): string {
  const key = keyBuffer(encryptionKey);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return [iv, tag, ciphertext].map((b) => b.toString("base64")).join(".");
}

export function decryptToken(encoded: string, encryptionKey: string): string {
  const key = keyBuffer(encryptionKey);
  const [ivB64, tagB64, dataB64] = encoded.split(".");
  if (!ivB64 || !tagB64 || !dataB64) {
    throw new Error("Malformed encrypted token.");
  }
  const iv = Buffer.from(ivB64, "base64");
  const tag = Buffer.from(tagB64, "base64");
  const data = Buffer.from(dataB64, "base64");
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString(
    "utf8"
  );
}
