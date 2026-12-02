import { NextRequest, NextResponse, after } from "next/server";
import { getEnv } from "@/lib/env";
import { verifyMetaSignature, decryptSecret } from "@/lib/crypto";
import { metaWebhookSchema } from "@/lib/messenger/client";
import { extractWebhookItems } from "@/lib/messenger/webhook-parser";
import { processInboundMessage } from "@/lib/messenger/processor";
import { processCommentEvent } from "@/lib/messenger/comment-automation";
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
    try {
      await prisma.webhookEvent.create({
        data: {
          idempotencyKey: `invalid_sig_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
          pageId: null,
          eventType: "signature_rejected",
          payloadJson: {
            pageId: firstPageId ?? null,
            hasSignature: Boolean(signatureHeader),
            hasAppSecret: Boolean(appSecret),
          },
          signatureValid: false,
          status: "FAILED",
          errorMessage: appSecret
            ? "X-Hub-Signature-256 mismatch — check META_APP_SECRET in Vercel"
            : "META_APP_SECRET is empty in Vercel Environment Variables",
        },
      });
    } catch {
      // Non-fatal
    }
    return NextResponse.json({ error: "Invalid webhook signature" }, { status: 401 });
  }

  if (parsed.data.object !== "page") {
    return NextResponse.json({ received: true, ignored: true }, { status: 200 });
  }

  const items = extractWebhookItems(parsed.data);
  let queuedCount = 0;
  let duplicateCount = 0;
  let ignoredEchoCount = 0;

  // Ensure every FacebookPage referenced in this webhook exists before inserting WebhookEvent (FK constraint)
  const uniquePageIds = Array.from(new Set(items.map((i) => i.pageId).filter(Boolean)));
  for (const pid of uniquePageIds) {
    await prisma.facebookPage.upsert({
      where: { pageId: pid },
      update: {},
      create: {
        pageId: pid,
        name: `Facebook Page ${pid}`,
        encryptedAccessToken: "",
        messengerEnabled: env.MESSENGER_ENABLED,
        graphApiVersion: env.META_GRAPH_API_VERSION,
      },
    });
  }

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

    const isServerlessMode = Boolean(process.env.VERCEL) || !process.env.REDIS_URL;

    if (isServerlessMode) {
      // On Vercel Serverless (without persistent worker), run asynchronously via Next.js after()
      // so Meta receives fast HTTP 200 immediately while AI still processes & replies reliably.
      after(async () => {
        try {
          if (item.eventType === "feed_comment") {
            const from = item.payload.from as { name?: string } | undefined;
            await processCommentEvent({
              pageId: item.pageId,
              postId: String(item.payload.post_id ?? ""),
              commentId: String(item.payload.comment_id ?? ""),
              commenterName: from?.name,
              message: String(item.payload.message ?? ""),
            });
          } else if (item.eventType === "messages" || item.eventType === "messaging_postbacks") {
            const sender = item.payload.sender as { id?: string } | undefined;
            const psid = sender?.id;
            if (psid) {
              const msg = item.payload.message as
                | { mid?: string; text?: string; attachments?: Array<{ type?: string; payload?: { url?: string } }> }
                | undefined;
              const pb = item.payload.postback as { payload?: string; title?: string } | undefined;
              const imageUrls = (msg?.attachments ?? [])
                .filter((a) => a.type === "image" && typeof a.payload?.url === "string")
                .map((a) => a.payload!.url!);
              const text = msg?.text ?? pb?.payload ?? pb?.title ?? (imageUrls.length ? "[ส่งรูปภาพ]" : "");
              if (text) {
                await processInboundMessage({
                  pageId: item.pageId,
                  psid,
                  externalMid: msg?.mid,
                  text,
                  imageUrls,
                  payloadJson: item.payload,
                  runAiImmediately: true,
                });
              }
            }
          }
          await prisma.webhookEvent.update({
            where: { id: savedEvent.id },
            data: { status: "PROCESSED", processedAt: new Date() },
          });
        } catch (err) {
          logger.error("webhook-serverless", "Background after() processing failed", {
            webhookEventId: savedEvent.id,
            error: err instanceof Error ? err.message : String(err),
          });
          await prisma.webhookEvent.update({
            where: { id: savedEvent.id },
            data: { status: "FAILED", errorMessage: err instanceof Error ? err.message : String(err) },
          });
        }
      });
    } else {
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
    }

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
