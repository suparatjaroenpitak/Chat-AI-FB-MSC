import { ConversationStatus } from "@prisma/client";

export type OutboundMessageCategory =
  | "STANDARD_RESPONSE"
  | "PROMOTIONAL"
  | "HUMAN_AGENT_REPLY"
  | "PRIVATE_REPLY";

export interface MessagingPolicyContext {
  conversationId: string;
  conversationStatus: ConversationStatus;
  lastUserInteractionAt: Date | null;
  isOptedOut: boolean;
  hasMarketingConsent: boolean;
  messageCategory: OutboundMessageCategory;
  isAiSender: boolean;
  recentOutboundCountInWindow: number;
  duplicateDetected: boolean;
  now?: Date;
}

export interface PolicyEvaluationResult {
  allowed: boolean;
  blockedReason?: string;
  messagingType: "RESPONSE" | "MESSAGE_TAG" | "NONE";
}

export const STANDARD_MESSAGING_WINDOW_MS = 24 * 60 * 60 * 1000; // 24 hours
export const MAX_OUTBOUND_PER_MINUTE = 10;

const OPT_OUT_PATTERNS = [
  /^(stop|unsubscribe|opt[- ]?out|ยกเลิกข้อความ|ไม่ต้องส่งแล้ว|หยุดส่ง|ปิดแจ้งเตือน)$/i,
];

export function isOptOutMessage(text: string): boolean {
  const normalized = text.trim();
  return OPT_OUT_PATTERNS.some((p) => p.test(normalized));
}

/**
 * Messaging Policy Engine:
 * Enforces Meta's 24-hour Standard Messaging Window, Opt-Out, Marketing Consent,
 * Human Handoff isolation, frequency caps, and duplicate prevention before every send.
 */
export function evaluateMessagingPolicy(ctx: MessagingPolicyContext): PolicyEvaluationResult {
  const now = ctx.now ?? new Date();

  // 1. Duplicate message prevention
  if (ctx.duplicateDetected) {
    return {
      allowed: false,
      blockedReason: "DUPLICATE_MESSAGE_PREVENTED",
      messagingType: "NONE",
    };
  }

  // 2. Opt-out check (always respected for automated & promotional messages)
  if (ctx.isOptedOut && ctx.messageCategory !== "HUMAN_AGENT_REPLY") {
    return {
      allowed: false,
      blockedReason: "USER_OPTED_OUT",
      messagingType: "NONE",
    };
  }

  // 3. Human Handoff Policy: AI must NEVER reply when human has taken over or AI is paused
  if (
    ctx.isAiSender &&
    (ctx.conversationStatus === "HUMAN_ACTIVE" ||
      ctx.conversationStatus === "AI_PAUSED" ||
      ctx.conversationStatus === "CLOSED")
  ) {
    return {
      allowed: false,
      blockedReason: `AI_BLOCKED_BY_CONVERSATION_STATUS_${ctx.conversationStatus}`,
      messagingType: "NONE",
    };
  }

  // 4. Frequency limit
  if (ctx.recentOutboundCountInWindow >= MAX_OUTBOUND_PER_MINUTE) {
    return {
      allowed: false,
      blockedReason: "MESSAGE_FREQUENCY_LIMIT_EXCEEDED",
      messagingType: "NONE",
    };
  }

  // 5. Private Reply from Comment (Meta allows a single private reply within 7 days of comment)
  if (ctx.messageCategory === "PRIVATE_REPLY") {
    return {
      allowed: true,
      messagingType: "RESPONSE",
    };
  }

  // 6. Standard 24-hour Messaging Window check
  if (!ctx.lastUserInteractionAt) {
    return {
      allowed: false,
      blockedReason: "NO_PRIOR_USER_INTERACTION",
      messagingType: "NONE",
    };
  }

  const elapsedMs = now.getTime() - ctx.lastUserInteractionAt.getTime();
  const within24h = elapsedMs >= 0 && elapsedMs <= STANDARD_MESSAGING_WINDOW_MS;

  if (!within24h) {
    // Strictly prohibit promotional or standard automated messages outside the 24h window.
    // Do NOT abuse Message Tags to bypass the 24h window.
    if (ctx.messageCategory === "PROMOTIONAL") {
      return {
        allowed: false,
        blockedReason: "PROMOTIONAL_OUTSIDE_24H_WINDOW",
        messagingType: "NONE",
      };
    }
    return {
      allowed: false,
      blockedReason: "OUTSIDE_24H_STANDARD_MESSAGING_WINDOW",
      messagingType: "NONE",
    };
  }

  // 7. Promotional eligibility inside window still requires marketing consent
  if (ctx.messageCategory === "PROMOTIONAL" && !ctx.hasMarketingConsent) {
    return {
      allowed: false,
      blockedReason: "MISSING_MARKETING_CONSENT",
      messagingType: "NONE",
    };
  }

  return {
    allowed: true,
    messagingType: "RESPONSE",
  };
}
