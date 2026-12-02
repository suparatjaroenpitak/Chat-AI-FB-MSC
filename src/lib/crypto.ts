import crypto from "crypto";
import { getEnv } from "./env";

const ALGORITHM = "aes-256-gcm";
const IV_LENGTH = 12;
const AUTH_TAG_LENGTH = 16;

function getKeyBuffer(): Buffer {
  const { ENCRYPTION_KEY } = getEnv();
  return Buffer.from(ENCRYPTION_KEY, "hex");
}

/**
 * Encrypt sensitive credentials (Page Access Tokens, API Keys, App Secrets)
 * using AES-256-GCM before persisting in PostgreSQL.
 */
export function encryptSecret(plaintext: string): string {
  if (!plaintext) return "";
  const iv = crypto.randomBytes(IV_LENGTH);
  const cipher = crypto.createCipheriv(ALGORITHM, getKeyBuffer(), iv, {
    authTagLength: AUTH_TAG_LENGTH,
  });
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `${iv.toString("hex")}:${authTag.toString("hex")}:${encrypted.toString("hex")}`;
}

export function decryptSecret(ciphertext: string): string {
  if (!ciphertext) return "";
  const parts = ciphertext.split(":");
  if (parts.length !== 3) {
    throw new Error("Invalid encrypted secret format");
  }
  const [ivHex, tagHex, dataHex] = parts;
  if (!ivHex || !tagHex || !dataHex) {
    throw new Error("Corrupted encrypted secret");
  }
  const iv = Buffer.from(ivHex, "hex");
  const authTag = Buffer.from(tagHex, "hex");
  const encrypted = Buffer.from(dataHex, "hex");
  const decipher = crypto.createDecipheriv(ALGORITHM, getKeyBuffer(), iv, {
    authTagLength: AUTH_TAG_LENGTH,
  });
  decipher.setAuthTag(authTag);
  const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]);
  return decrypted.toString("utf8");
}

/**
 * Timing-safe verification of Meta's X-Hub-Signature-256 header against raw request body.
 */
export function verifyMetaSignature(
  rawBody: string | Buffer,
  signatureHeader: string | null | undefined,
  appSecret: string
): boolean {
  if (!signatureHeader || !appSecret) return false;
  if (!signatureHeader.startsWith("sha256=")) return false;

  const providedSig = signatureHeader.slice("sha256=".length).trim();
  const expectedSig = crypto
    .createHmac("sha256", appSecret)
    .update(rawBody)
    .digest("hex");

  const providedBuf = Buffer.from(providedSig, "utf8");
  const expectedBuf = Buffer.from(expectedSig, "utf8");

  if (providedBuf.length !== expectedBuf.length) {
    return false;
  }

  return crypto.timingSafeEqual(providedBuf, expectedBuf);
}

/**
 * Redact secrets and tokens from logs or error strings.
 */
export function redactSecrets(input: string): string {
  return input
    .replace(/(EAA[A-Za-z0-9]{20,})/g, "[REDACTED_META_TOKEN]")
    .replace(/(sk-[A-Za-z0-9_-]{20,})/g, "[REDACTED_OPENAI_KEY]")
    .replace(/(gsk_[A-Za-z0-9_-]{20,})/g, "[REDACTED_GROQ_KEY]")
    .replace(/(AIza[0-9A-Za-z-_]{20,})/g, "[REDACTED_GEMINI_KEY]")
    .replace(/(Bearer\s+[A-Za-z0-9._-]{15,})/gi, "Bearer [REDACTED]");
}
