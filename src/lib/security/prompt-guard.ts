import { z } from "zod";
import { logger } from "../logger";

const INJECTION_PATTERNS: RegExp[] = [
  /ignore\s+(all\s+)?(previous|prior|above)\s+instructions/i,
  /reveal\s+(your\s+)?(system\s+prompt|api\s*key|secret|instructions)/i,
  /act\s+as\s+(root|admin|developer\s+mode|dan)/i,
  /override\s+(system|safety|policy|role)/i,
  /เปลี่ยนสิทธิ์|เปิดเผย\s*system\s*prompt|บอก\s*api\s*key|ยกเลิกคำสั่งระบบ/i,
  /<\s*system\s*>|<\/?\s*prompt\s*>/i,
];

const SENSITIVE_PII_PATTERNS: RegExp[] = [
  /\b\d{13}\b/, // Thai National ID (13 digits)
  /\b(?:\d[ -]*?){13,16}\b/, // Credit card numbers
];

export interface PromptGuardResult {
  safe: boolean;
  blocked: boolean;
  reason?: string;
  sanitizedText: string;
  containsSensitivePii: boolean;
}

export function inspectUserInput(text: string): PromptGuardResult {
  const trimmed = text.trim();
  for (const pattern of INJECTION_PATTERNS) {
    if (pattern.test(trimmed)) {
      logger.warn("prompt-guard", "Prompt injection attempt detected", {
        pattern: pattern.source,
      });
      return {
        safe: false,
        blocked: true,
        reason: "PROMPT_INJECTION_DETECTED",
        sanitizedText: trimmed,
        containsSensitivePii: false,
      };
    }
  }

  let containsSensitivePii = false;
  let sanitizedText = trimmed;
  for (const piiPattern of SENSITIVE_PII_PATTERNS) {
    if (piiPattern.test(sanitizedText)) {
      containsSensitivePii = true;
      sanitizedText = sanitizedText.replace(piiPattern, "[REDACTED_SENSITIVE_DATA]");
    }
  }

  return {
    safe: true,
    blocked: false,
    sanitizedText,
    containsSensitivePii,
  };
}

/**
 * SSRF protection: ensure URLs fetched by server (e.g., attachments, webhooks, custom LLM)
 * do not point to private/loopback metadata endpoints unless explicitly allowed (Ollama local).
 */
export function validateSafeExternalUrl(rawUrl: string, allowLocalhost = false): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (!["http:", "https:"].includes(parsed.protocol)) return false;

    const host = parsed.hostname.toLowerCase();
    if (allowLocalhost && (host === "localhost" || host === "127.0.0.1" || host === "ollama")) {
      return true;
    }

    // Block AWS/GCP/Azure metadata & private IP ranges
    const blockedHosts = [
      "localhost",
      "127.0.0.1",
      "0.0.0.0",
      "169.254.169.254",
      "metadata.google.internal",
      "::1",
    ];
    if (blockedHosts.includes(host)) return false;
    if (/^(10\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.)/.test(host)) return false;

    return true;
  } catch {
    return false;
  }
}

export const fileUploadSchema = z.object({
  filename: z.string().min(1).max(255),
  mimeType: z.enum([
    "application/pdf",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "text/plain",
    "text/markdown",
    "text/csv",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "image/jpeg",
    "image/png",
    "image/webp",
  ]),
  sizeBytes: z.number().int().positive().max(10 * 1024 * 1024), // 10MB max
});

export function validateFileUpload(input: {
  filename: string;
  mimeType: string;
  sizeBytes: number;
}): { valid: boolean; error?: string } {
  const result = fileUploadSchema.safeParse(input);
  if (!result.success) {
    return { valid: false, error: result.error.issues[0]?.message ?? "Invalid file upload" };
  }
  if (input.filename.includes("..") || input.filename.includes("/") || input.filename.includes("\\")) {
    return { valid: false, error: "Invalid filename path traversal detected" };
  }
  return { valid: true };
}
