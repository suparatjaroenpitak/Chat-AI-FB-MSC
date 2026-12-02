import { prisma } from "../prisma";
import { getEnv } from "../env";
import { createMessengerAdapter } from "./client";
import { checkRateLimit } from "../rate-limit";
import { logger } from "../logger";

export interface IncomingCommentInput {
  pageId: string;
  postId: string;
  commentId: string;
  commenterName?: string;
  message: string;
}

export interface CommentAutomationResult {
  processed: boolean;
  matchedRuleId?: string;
  publicReplied: boolean;
  privateReplied: boolean;
  blockedReason?: string;
}

export function matchCommentKeyword(
  message: string,
  keywords: string[],
  matchType: "EXACT" | "CONTAINS" | "INTENT" | "REGEX"
): boolean {
  const normalized = message.trim().toLowerCase();
  return keywords.some((kw) => {
    const k = kw.trim().toLowerCase();
    if (!k) return false;
    if (matchType === "EXACT") return normalized === k;
    if (matchType === "REGEX") {
      try {
        return new RegExp(kw, "i").test(message);
      } catch {
        return false;
      }
    }
    return normalized.includes(k);
  });
}

export async function processCommentEvent(
  input: IncomingCommentInput
): Promise<CommentAutomationResult> {
  const env = getEnv();

  // Idempotency: skip if commentId already processed
  const existing = await prisma.commentEvent.findUnique({
    where: { commentId: input.commentId },
  });
  if (existing) {
    return {
      processed: false,
      publicReplied: existing.publicReplied,
      privateReplied: existing.privateReplied,
      blockedReason: "DUPLICATE_COMMENT_EVENT",
    };
  }

  const page = await prisma.facebookPage.findUnique({
    where: { pageId: input.pageId },
  });

  if (!env.COMMENT_AUTOMATION_ENABLED || !page?.commentAutoEnabled) {
    await prisma.commentEvent.create({
      data: {
        pageId: input.pageId,
        postId: input.postId,
        commentId: input.commentId,
        commenterName: input.commenterName,
        message: input.message,
        blockedReason: "COMMENT_AUTOMATION_DISABLED",
      },
    });
    return {
      processed: false,
      publicReplied: false,
      privateReplied: false,
      blockedReason: "COMMENT_AUTOMATION_DISABLED",
    };
  }

  const rules = await prisma.commentAutomationRule.findMany({
    where: { pageId: input.pageId, isActive: true },
  });

  const matched = rules.find((r) =>
    matchCommentKeyword(input.message, r.keywords, r.matchType)
  );

  if (!matched) {
    await prisma.commentEvent.create({
      data: {
        pageId: input.pageId,
        postId: input.postId,
        commentId: input.commentId,
        commenterName: input.commenterName,
        message: input.message,
        blockedReason: "NO_KEYWORD_MATCH",
      },
    });
    return {
      processed: false,
      publicReplied: false,
      privateReplied: false,
      blockedReason: "NO_KEYWORD_MATCH",
    };
  }

  // Anti-spam hourly rate limit per rule
  const rl = await checkRateLimit(
    `comment:rule:${matched.id}`,
    matched.maxRepliesPerHr,
    60 * 60 * 1000
  );
  if (!rl.allowed) {
    await prisma.commentEvent.create({
      data: {
        pageId: input.pageId,
        postId: input.postId,
        commentId: input.commentId,
        commenterName: input.commenterName,
        message: input.message,
        matchedRuleId: matched.id,
        blockedReason: "COMMENT_RATE_LIMIT_EXCEEDED",
      },
    });
    return {
      processed: false,
      matchedRuleId: matched.id,
      publicReplied: false,
      privateReplied: false,
      blockedReason: "COMMENT_RATE_LIMIT_EXCEEDED",
    };
  }

  const adapter = createMessengerAdapter(page);
  let publicReplied = false;
  let privateReplied = false;

  const pubRes = await adapter.replyToComment(input.commentId, matched.publicReplyText);
  publicReplied = pubRes.success;

  if (matched.privateReplyText) {
    const privRes = await adapter.sendPrivateReply(input.commentId, matched.privateReplyText);
    privateReplied = privRes.success;
  }

  await prisma.commentEvent.create({
    data: {
      pageId: input.pageId,
      postId: input.postId,
      commentId: input.commentId,
      commenterName: input.commenterName,
      message: input.message,
      matchedRuleId: matched.id,
      publicReplied,
      privateReplied,
    },
  });

  logger.info("comment-automation", "Processed comment event", {
    commentId: input.commentId,
    matchedRuleId: matched.id,
    publicReplied,
    privateReplied,
  });

  return {
    processed: true,
    matchedRuleId: matched.id,
    publicReplied,
    privateReplied,
  };
}
