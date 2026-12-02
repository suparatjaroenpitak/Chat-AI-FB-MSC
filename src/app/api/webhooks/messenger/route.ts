import { NextRequest, NextResponse } from "next/server";
import crypto from "crypto";
import { getEnv } from "@/lib/env";
import { verifyMetaSignature, decryptSecret } from "@/lib/crypto";
import { metaWebhookSchema } from "@/lib/messenger/client";
import { prisma } from "@/lib/prisma";
import { enqueueJob, QUEUE_NAMES } from "@/workers/queues";
import { logger } from "@/lib/logger";

/**
 * GET /api/webhooks/messenger
 * Meta Webhook Verification Endpoint:
 * Verifies hub.mode === "subscribe" and hub.verify_token matches configured verify token.
 */
export async function GET(req: NextRequest): Promise<NextResponse> {
  const { searchParams } = new URL(req.url);
  const mode = searchParams.get("hub.mode");
  const token = searchParams.get("hub.verify_token");
  const challenge = searchParams.get("hub.challenge");

  const env = getEnv();

  if (mode === "subscribe" && token && challenge) {
    // Match against env verify token OR any active FacebookPage verifyToken
    let tokenMatches = token === env.META_VERIFY_TOKEN;
    if (!tokenMatches) {
      try {
        const page = await prisma.facebookPage.findFirst({
          where: { verifyToken: token, isActive: true },
          select: { id: true },
        });
        tokenMatches = Boolean(page);
      } catch {
        // Ignore DB error during verification fallback
      }
    }

    if (tokenMatches) {
      logger.info("webhook", "Meta webhook verified successfully");
      return new NextResponse(challenge, {
        status: 200,
        headers: { "Content-Type": "text/plain" },
      });
    }
  }

  logger.warn("webhook", "Meta webhook verification failed", { mode });
  return NextResponse.json({ error: "Forbidden: Invalid verify token" }, { status: 403 });
}

interface ParsedWebhookItem {
  idempotencyKey: string;
  pageId: string;
  eventType: string;
  isEcho: boolean;
  payload: Record<string, unknown>;
}

export function extractWebhookItems(
  body: {
    object: string;
    entry: Array<{
      id: string;
      time?: number;
      messaging?: Array<Record<string, unknown>>;
      changes?: Array<Record<string, unknown>>;
    }>;
  }
): ParsedWebhookItem[] {
  const items: ParsedWebhookItem[] = [];

  for (const entry of body.entry) {
    const pageId = entry.id;

    // 1. Messenger events
    if (Array.isArray(entry.messaging)) {
      for (const ev of entry.messaging) {
        const msg = ev.message as Record<string, unknown> | undefined;
        const postback = ev.postback as Record<string, unknown> | undefined;
        const delivery = ev.delivery as Record<string, unknown> | undefined;
        const read = ev.read as Record<string, unknown> | undefined;
        const referral = ev.referral as Record<string, unknown> | undefined;
        const sender = ev.sender as { id?: string } | undefined;
        const ts = String(ev.timestamp ?? entry.time ?? Date.now());

        const isEcho = Boolean(msg?.is_echo) || sender?.id === pageId;
        let eventType = "unknown";
        let uniqueSeed = `${pageId}:${sender?.id ?? "unknown"}:${ts}`;

        if (msg) {
          eventType = isEcho ? "message_echoes" : "messages";
          uniqueSeed = typeof msg.mid === "string" ? `mid:${msg.mid}` : `${uniqueSeed}:msg`;
        } else if (postback) {
          eventType = "messaging_postbacks";
          uniqueSeed = `${uniqueSeed}:pb:${String(postback.payload ?? "")}`;
        } else if (delivery) {
          eventType = "message_deliveries";
          uniqueSeed = `${uniqueSeed}:del:${String(delivery.watermark ?? "")}`;
        } else if (read) {
          eventType = "message_reads";
          uniqueSeed = `${uniqueSeed}:read:${String(read.watermark ?? "")}`;
        } else if (referral) {
          eventType = "messaging_referrals";
          uniqueSeed = `${uniqueSeed}:ref:${String(referral.ref ?? "")}`;
        }

        const idempotencyKey = crypto.createHash("sha256").update(uniqueSeed).digest("hex");
        items.push({ idempotencyKey, pageId, eventType, isEcho, payload: ev });
      }
    }

    // 2. Feed / Comment events
    if (Array.isArray(entry.changes)) {
      for (const ch of entry.changes) {
        if (ch.field === "feed") {
          const val = ch.value as Record<string, unknown> | undefined;
          if (val?.item === "comment" && val?.verb === "add") {
            const commentId = String(val.comment_id ?? `${pageId}:${Date.now()}`);
            const from = val.from as { id?: string } | undefined;
            const isSelfComment = from?.id === pageId;
            const idempotencyKey = crypto
              .createHash("sha256")
              .update(`comment:${commentId}`)
              .digest("hex");
            items.push({
              idempotencyKey,
              pageId,
              eventType: "feed_comment",
              isEcho: isSelfComment,
              payload: val,
            });
          }
        }
      }
    }
  }

  return items;
}

/**
 * POST /api/webhooks/messenger
 * 1. Reads raw request body for HMAC-SHA256 X-Hub-Signature-256 verification
 * 2. Prevents self-reply (message_echoes / sender === pageId)
 * 3. Deduplicates via WebhookEvent.idempotencyKey
 * 4. Enqueues to persistent BullMQ queue BEFORE returning fast HTTP 200 to Meta
 */
export async function POST(req: NextRequest): Promise<NextResponse> {
  const rawBody = await req.text();
  const signatureHeader = req.headers.get("x-hub-signature-256");
  const env = getEnv();

  // Parse payload early to check page-specific secret if needed
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload" }, { status: 400 });
  }

  const parsed = metaWebhookSchema.safeParse(parsedJson);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid Meta webhook schema", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  // Verify X-Hub-Signature-256 against global META_APP_SECRET or Page-specific secret
  let appSecret = env.META_APP_SECRET;
  const firstPageId = parsed.data.entry[0]?.id;
  if (!appSecret && firstPageId) {
    try {
      const page = await prisma.facebookPage.findUnique({
        where: { pageId: firstPageId },
        select: { encryptedAppSecret: true },
      });
      if (page?.encryptedAppSecret) {
        appSecret = decryptSecret(page.encryptedAppSecret);
      }
    } catch {
      // Fall through
    }
  }

  if (!verifyMetaSignature(rawBody, signatureHeader, appSecret)) {
    logger.warn("webhook", "Invalid X-Hub-Signature-256 rejected", {
      pageId: firstPageId,
      hasSignature: Boolean(signatureHeader),
    });
    return NextResponse.json({ error: "Invalid webhook signature" }, { status: 401 });
  }

  if (parsed.data.object !== "page") {
    return NextResponse.json({ received: true, ignored: true }, { status: 200 });
  }

  const items = extractWebhookItems(parsed.data);
  let queuedCount = 0;
  let duplicateCount = 0;
  let ignoredEchoCount = 0;

  for (const item of items) {
    // Check idempotency in DB
    const existing = await prisma.webhookEvent.findUnique({
      where: { idempotencyKey: item.idempotencyKey },
      select: { id: true },
    });

    if (existing) {
      duplicateCount += 1;
      continue;
    }

    // Prevent self-reply on echoes
    if (item.isEcho) {
      ignoredEchoCount += 1;
      await prisma.webhookEvent.create({
        data: {
          idempotencyKey: item.idempotencyKey,
          pageId: item.pageId,
          eventType: item.eventType,
          payloadJson: item.payload as object,
          signatureValid: true,
          status: "IGNORED",
        },
      });
      continue;
    }

    // Persist webhook event first
    const savedEvent = await prisma.webhookEvent.create({
      data: {
        idempotencyKey: item.idempotencyKey,
        pageId: item.pageId,
        eventType: item.eventType,
        payloadJson: item.payload as object,
        signatureValid: true,
        status: "QUEUED",
      },
    });

    // Enqueue to persistent BullMQ queue before replying HTTP 200
    const targetQueue =
      item.eventType === "feed_comment"
        ? QUEUE_NAMES.COMMENT_PROCESSING
        : QUEUE_NAMES.MESSENGER_INBOUND;

    await enqueueJob(
      targetQueue,
      item.eventType,
      {
        webhookEventId: savedEvent.id,
        idempotencyKey: item.idempotencyKey,
        pageId: item.pageId,
        eventType: item.eventType,
        payload: item.payload,
      },
      { jobId: item.idempotencyKey }
    );

    queuedCount += 1;
  }

  return NextResponse.json(
    {
      status: "EVENT_RECEIVED",
      queued: queuedCount,
      duplicates: duplicateCount,
      ignoredEchoes: ignoredEchoCount,
    },
    { status: 200 }
  );
}
