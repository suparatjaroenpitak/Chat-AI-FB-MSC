import crypto from "crypto";
import { prisma } from "../prisma";
import { acquireConversationLock, releaseConversationLock } from "../redis";
import { evaluateMessagingPolicy, OutboundMessageCategory } from "../policy/messaging-policy";
import { createMessengerAdapter, ProductCardElement, QuickReplyItem } from "./client";
import { evaluateAutoReplyRules } from "../workflow/engine";
import { runMultiAgentPipeline } from "../ai/agents/router";
import { publishRealtimeEvent } from "../realtime";
import { logger } from "../logger";

export interface PolicyCheckedOutboundInput {
  conversationId: string;
  text?: string;
  imageUrl?: string;
  productCards?: ProductCardElement[];
  quickReplies?: QuickReplyItem[];
  category: OutboundMessageCategory;
  isAiSender: boolean;
  senderId?: string;
  agentKey?: string;
  detectedIntent?: string;
  responseTimeMs?: number;
  idempotencySeed?: string;
}

export interface PolicyCheckedOutboundResult {
  sent: boolean;
  blocked: boolean;
  blockedReason?: string;
  outboundId: string;
  externalMid?: string;
}

/**
 * Re-evaluates Messaging Policy (24h window, opt-out, frequency cap, duplicate check, handoff)
 * immediately before sending to Meta Messenger API or Mock Simulator Adapter.
 */
export async function sendPolicyCheckedOutboundMessage(
  input: PolicyCheckedOutboundInput
): Promise<PolicyCheckedOutboundResult> {
  const conv = await prisma.conversation.findUnique({
    where: { id: input.conversationId },
    include: {
      customer: { include: { consents: true } },
      page: true,
    },
  });

  if (!conv) {
    throw new Error(`Conversation ${input.conversationId} not found`);
  }

  const oneMinuteAgo = new Date(Date.now() - 60_000);
  const recentOutboundCount = await prisma.outboundMessage.count({
    where: {
      conversationId: conv.id,
      status: "SENT",
      createdAt: { gte: oneMinuteAgo },
    },
  });

  const idempotencyKey = crypto
    .createHash("sha256")
    .update(
      input.idempotencySeed ??
        `${conv.id}:${input.text ?? ""}:${input.productCards?.length ?? 0}:${Math.floor(Date.now() / 5000)}`
    )
    .digest("hex");

  const existingOutbound = await prisma.outboundMessage.findUnique({
    where: { idempotencyKey },
  });

  const hasMarketingConsent = conv.customer.consents.some(
    (c) => c.consentType === "MARKETING" && c.granted
  );

  const policy = evaluateMessagingPolicy({
    conversationId: conv.id,
    conversationStatus: conv.status,
    lastUserInteractionAt: conv.lastCustomerMsgAt ?? conv.customer.lastInteractionAt,
    isOptedOut: conv.customer.isOptedOut,
    hasMarketingConsent,
    messageCategory: input.category,
    isAiSender: input.isAiSender,
    recentOutboundCountInWindow: recentOutboundCount,
    duplicateDetected: Boolean(existingOutbound),
  });

  if (!policy.allowed) {
    const blockedRecord = existingOutbound
      ? existingOutbound
      : await prisma.outboundMessage.create({
          data: {
            conversationId: conv.id,
            idempotencyKey,
            messageType: input.productCards?.length ? "CAROUSEL" : "TEXT",
            payloadJson: {
              text: input.text,
              productCards: input.productCards ?? [],
              quickReplies: input.quickReplies ?? [],
            } as object,
            status: "BLOCKED_BY_POLICY",
            blockedReason: policy.blockedReason ?? "POLICY_BLOCKED",
          },
        });

    logger.warn("messenger-processor", "Outbound message blocked by Messaging Policy", {
      conversationId: conv.id,
      reason: policy.blockedReason,
    });

    return {
      sent: false,
      blocked: true,
      blockedReason: policy.blockedReason,
      outboundId: blockedRecord.id,
    };
  }

  const outbound = await prisma.outboundMessage.create({
    data: {
      conversationId: conv.id,
      idempotencyKey,
      messageType: input.productCards?.length ? "CAROUSEL" : input.imageUrl ? "IMAGE" : "TEXT",
      payloadJson: {
        text: input.text,
        imageUrl: input.imageUrl,
        productCards: input.productCards ?? [],
        quickReplies: input.quickReplies ?? [],
      } as object,
      status: "QUEUED",
    },
  });

  const adapter = createMessengerAdapter(conv.page);
  let lastExternalMid: string | undefined;
  let sendError: string | undefined;

  await adapter.sendSenderAction(conv.customer.psid, "typing_off");

  if (input.text) {
    const res = await adapter.sendText(conv.customer.psid, input.text, input.quickReplies);
    if (res.success) lastExternalMid = res.messageId;
    else sendError = res.error;
  }

  if (!sendError && input.imageUrl) {
    const res = await adapter.sendImage(conv.customer.psid, input.imageUrl);
    if (res.success) lastExternalMid = res.messageId;
    else sendError = res.error;
  }

  if (!sendError && input.productCards && input.productCards.length > 0) {
    const res = await adapter.sendProductCarousel(conv.customer.psid, input.productCards);
    if (res.success) lastExternalMid = res.messageId;
    else sendError = res.error;
  }

  if (sendError) {
    await prisma.outboundMessage.update({
      where: { id: outbound.id },
      data: {
        status: "FAILED",
        attempts: { increment: 1 },
        errorMessage: sendError,
      },
    });
    return {
      sent: false,
      blocked: false,
      blockedReason: sendError,
      outboundId: outbound.id,
    };
  }

  await prisma.$transaction(async (tx) => {
    await tx.outboundMessage.update({
      where: { id: outbound.id },
      data: {
        status: "SENT",
        externalMid: lastExternalMid,
        attempts: { increment: 1 },
        sentAt: new Date(),
      },
    });

    await tx.message.create({
      data: {
        conversationId: conv.id,
        externalMid: lastExternalMid,
        direction: "OUTBOUND",
        senderType: input.isAiSender ? "AI" : "HUMAN_AGENT",
        senderId: input.senderId ?? input.agentKey ?? "ai",
        text: input.text ?? null,
        payloadJson:
          input.productCards?.length || input.quickReplies?.length
            ? ({
                productCards: input.productCards ?? [],
                quickReplies: input.quickReplies ?? [],
              } as object)
            : undefined,
        detectedIntent: input.detectedIntent,
        agentKey: input.agentKey,
        responseTimeMs: input.responseTimeMs,
      },
    });

    await tx.conversation.update({
      where: { id: conv.id },
      data: {
        lastBotMsgAt: new Date(),
        lastMessagePreview: (input.text ?? "[Product Cards]").slice(0, 120),
      },
    });
  });

  publishRealtimeEvent({
    type: "MESSAGE_SENT",
    pageId: conv.pageId,
    conversationId: conv.id,
    payload: {
      text: input.text,
      productCards: input.productCards ?? [],
      senderType: input.isAiSender ? "AI" : "HUMAN_AGENT",
      agentKey: input.agentKey,
    },
  });

  return {
    sent: true,
    blocked: false,
    outboundId: outbound.id,
    externalMid: lastExternalMid,
  };
}

/**
 * Processes an inbound message / postback from Meta Webhook or Simulator.
 */
export async function processInboundMessage(params: {
  pageId: string;
  psid: string;
  senderName?: string;
  externalMid?: string;
  text: string;
  imageUrls?: string[];
  payloadJson?: Record<string, unknown>;
  runAiImmediately?: boolean;
}): Promise<{
  conversationId: string;
  customerId: string;
  messageId: string;
  aiReply?: {
    replyText: string;
    agentKey: string;
    detectedIntent: string;
    productCards: ProductCardElement[];
    quickReplies: QuickReplyItem[];
    handoffTriggered: boolean;
    policyBlockedReason?: string;
  };
}> {
  // Ensure FacebookPage exists (auto-register simulator page if needed)
  await prisma.facebookPage.upsert({
    where: { pageId: params.pageId },
    update: {},
    create: {
      pageId: params.pageId,
      name: `Facebook Page ${params.pageId}`,
      encryptedAccessToken: "",
      messengerEnabled: false,
    },
  });

  // Upsert customer strictly scoped by (pageId, psid)
  const now = new Date();
  const retentionDate = new Date(now.getTime() + 365 * 24 * 60 * 60 * 1000); // 1 year PDPA retention
  const customer = await prisma.messengerCustomer.upsert({
    where: { pageId_psid: { pageId: params.pageId, psid: params.psid } },
    update: {
      lastInteractionAt: now,
      ...(params.senderName ? { firstName: params.senderName } : {}),
    },
    create: {
      pageId: params.pageId,
      psid: params.psid,
      firstName: params.senderName ?? `Customer ${params.psid.slice(-4)}`,
      lastInteractionAt: now,
      retentionExpiresAt: retentionDate,
    },
  });

  // Find active conversation or create new one
  let conversation = await prisma.conversation.findFirst({
    where: {
      pageId: params.pageId,
      customerId: customer.id,
      status: { not: "CLOSED" },
    },
    orderBy: { updatedAt: "desc" },
  });

  if (!conversation) {
    conversation = await prisma.conversation.create({
      data: {
        pageId: params.pageId,
        customerId: customer.id,
        status: "AI_ACTIVE",
        lastCustomerMsgAt: now,
        lastMessagePreview: params.text.slice(0, 120),
        unreadCount: 1,
      },
    });
  } else {
    conversation = await prisma.conversation.update({
      where: { id: conversation.id },
      data: {
        lastCustomerMsgAt: now,
        lastMessagePreview: params.text.slice(0, 120),
        unreadCount: { increment: 1 },
      },
    });
  }

  // Deduplicate message by externalMid if provided
  if (params.externalMid) {
    const dup = await prisma.message.findUnique({
      where: { externalMid: params.externalMid },
    });
    if (dup) {
      return {
        conversationId: conversation.id,
        customerId: customer.id,
        messageId: dup.id,
      };
    }
  }

  const savedMsg = await prisma.message.create({
    data: {
      conversationId: conversation.id,
      externalMid: params.externalMid,
      direction: "INBOUND",
      senderType: "CUSTOMER",
      senderId: params.psid,
      text: params.text,
      payloadJson: (params.payloadJson ?? undefined) as object | undefined,
      ...(params.imageUrls?.length
        ? {
            attachments: {
              create: params.imageUrls.map((url) => ({
                type: "image",
                url,
              })),
            },
          }
        : {}),
    },
  });

  publishRealtimeEvent({
    type: "MESSAGE_RECEIVED",
    pageId: params.pageId,
    conversationId: conversation.id,
    payload: {
      messageId: savedMsg.id,
      text: params.text,
      customerName: customer.firstName,
    },
  });

  if (!params.runAiImmediately) {
    return {
      conversationId: conversation.id,
      customerId: customer.id,
      messageId: savedMsg.id,
    };
  }

  const aiReply = await runAiReplyWithLock({
    pageId: params.pageId,
    customerId: customer.id,
    conversationId: conversation.id,
    text: params.text,
    imageUrls: params.imageUrls,
    triggerMessageId: savedMsg.id,
  });

  return {
    conversationId: conversation.id,
    customerId: customer.id,
    messageId: savedMsg.id,
    aiReply: aiReply ?? undefined,
  };
}

/**
 * Runs AI response with distributed per-conversation lock so AI never responds
 * concurrently to the same conversation.
 */
export async function runAiReplyWithLock(params: {
  pageId: string;
  customerId: string;
  conversationId: string;
  text: string;
  imageUrls?: string[];
  triggerMessageId?: string;
}): Promise<{
  replyText: string;
  agentKey: string;
  detectedIntent: string;
  productCards: ProductCardElement[];
  quickReplies: QuickReplyItem[];
  handoffTriggered: boolean;
  policyBlockedReason?: string;
} | null> {
  const locked = await acquireConversationLock(params.conversationId, 30_000);
  if (!locked) {
    logger.warn("messenger-processor", "Skipped concurrent AI response due to active lock", {
      conversationId: params.conversationId,
    });
    return null;
  }

  const startedAt = Date.now();
  try {
    const conv = await prisma.conversation.findUnique({
      where: { id: params.conversationId },
      include: { page: true, customer: true },
    });
    if (!conv) return null;

    // Respect Human Handoff immediately
    if (conv.status !== "AI_ACTIVE") {
      return {
        replyText: "",
        agentKey: conv.activeAgentKey ?? "router",
        detectedIntent: "AI_PAUSED_FOR_HUMAN",
        productCards: [],
        quickReplies: [],
        handoffTriggered: false,
        policyBlockedReason: `CONVERSATION_STATUS_${conv.status}`,
      };
    }

    const adapter = createMessengerAdapter(conv.page);
    await adapter.sendSenderAction(conv.customer.psid, "mark_seen");
    await adapter.sendSenderAction(conv.customer.psid, "typing_on");

    // 1. Check Auto-Reply Rules first
    const autoRule = await evaluateAutoReplyRules(params.pageId, params.text);
    if (autoRule.matched && autoRule.responseText) {
      const responseTimeMs = Date.now() - startedAt;
      const sendRes = await sendPolicyCheckedOutboundMessage({
        conversationId: conv.id,
        text: autoRule.responseText,
        quickReplies: autoRule.quickReplies,
        category: "STANDARD_RESPONSE",
        isAiSender: true,
        agentKey: "auto_reply_rule",
        detectedIntent: "AUTO_REPLY_MATCH",
        responseTimeMs,
        idempotencySeed: `auto:${params.triggerMessageId ?? Date.now()}`,
      });
      return {
        replyText: autoRule.responseText,
        agentKey: "auto_reply_rule",
        detectedIntent: "AUTO_REPLY_MATCH",
        productCards: [],
        quickReplies: autoRule.quickReplies ?? [],
        handoffTriggered: false,
        policyBlockedReason: sendRes.blocked ? sendRes.blockedReason : undefined,
      };
    }

    // 2. Run Multi-Agent Pipeline (Agents 01–08)
    const aiResult = await runMultiAgentPipeline({
      pageId: params.pageId,
      customerId: params.customerId,
      conversationId: params.conversationId,
      text: params.text,
      imageUrls: params.imageUrls,
    });

    const responseTimeMs = Date.now() - startedAt;

    const sendRes = await sendPolicyCheckedOutboundMessage({
      conversationId: conv.id,
      text: aiResult.replyText,
      productCards: aiResult.productCards,
      quickReplies: aiResult.quickReplies,
      category: "STANDARD_RESPONSE",
      isAiSender: true,
      agentKey: aiResult.agentKey,
      detectedIntent: aiResult.detectedIntent,
      responseTimeMs,
      idempotencySeed: `ai:${params.triggerMessageId ?? Date.now()}`,
    });

    return {
      replyText: aiResult.replyText,
      agentKey: aiResult.agentKey,
      detectedIntent: aiResult.detectedIntent,
      productCards: aiResult.productCards,
      quickReplies: aiResult.quickReplies,
      handoffTriggered: aiResult.handoffTriggered,
      policyBlockedReason: sendRes.blocked ? sendRes.blockedReason : undefined,
    };
  } finally {
    await releaseConversationLock(params.conversationId);
  }
}
