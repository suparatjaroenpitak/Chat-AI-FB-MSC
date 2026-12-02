import { Worker, Job } from "bullmq";
import { createRedisConnection } from "../lib/redis";
import { QUEUE_NAMES, enqueueJob, moveToDeadLetter } from "./queues";
import { processInboundMessage, sendPolicyCheckedOutboundMessage } from "../lib/messenger/processor";
import { processCommentEvent } from "../lib/messenger/comment-automation";
import { prisma } from "../lib/prisma";
import { logger } from "../lib/logger";

async function handleInboundJob(job: Job): Promise<void> {
  const { webhookEventId, pageId, eventType, payload } = job.data as {
    webhookEventId: string;
    pageId: string;
    eventType: string;
    payload: Record<string, unknown>;
  };

  try {
    const sender = payload.sender as { id?: string } | undefined;
    const psid = sender?.id;

    if (eventType === "messages" && psid) {
      const msg = payload.message as
        | {
            mid?: string;
            text?: string;
            attachments?: Array<{ type?: string; payload?: { url?: string } }>;
          }
        | undefined;
      const imageUrls = (msg?.attachments ?? [])
        .filter((a) => a.type === "image" && typeof a.payload?.url === "string")
        .map((a) => a.payload!.url!);

      const res = await processInboundMessage({
        pageId,
        psid,
        externalMid: msg?.mid,
        text: msg?.text ?? (imageUrls.length > 0 ? "[ส่งรูปภาพ]" : ""),
        imageUrls,
        payloadJson: payload,
        runAiImmediately: false,
      });

      await enqueueJob(
        QUEUE_NAMES.AI_RESPONSE,
        "generate-ai-reply",
        {
          pageId,
          customerId: res.customerId,
          conversationId: res.conversationId,
          text: msg?.text ?? (imageUrls.length > 0 ? "[ส่งรูปภาพ]" : ""),
          imageUrls,
          triggerMessageId: res.messageId,
        },
        { jobId: `ai:${res.messageId}` }
      );
    } else if (eventType === "messaging_postbacks" && psid) {
      const pb = payload.postback as { payload?: string; title?: string } | undefined;
      const text = pb?.payload || pb?.title || "GET_STARTED";
      const res = await processInboundMessage({
        pageId,
        psid,
        text,
        payloadJson: payload,
        runAiImmediately: false,
      });
      await enqueueJob(QUEUE_NAMES.AI_RESPONSE, "generate-ai-reply", {
        pageId,
        customerId: res.customerId,
        conversationId: res.conversationId,
        text,
        triggerMessageId: res.messageId,
      });
    } else if (eventType === "message_deliveries" || eventType === "message_reads") {
      // Update delivery/read receipts where applicable
      const delivery = payload.delivery as { mids?: string[] } | undefined;
      if (delivery?.mids?.length) {
        await prisma.message.updateMany({
          where: { externalMid: { in: delivery.mids } },
          data: { deliveredAt: new Date() },
        });
      }
    }

    if (webhookEventId) {
      await prisma.webhookEvent.update({
        where: { id: webhookEventId },
        data: { status: "PROCESSED", processedAt: new Date() },
      });
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (webhookEventId) {
      await prisma.webhookEvent.update({
        where: { id: webhookEventId },
        data: { status: "FAILED", errorMessage: msg },
      });
    }
    throw err;
  }
}

export function startMessengerWorkers() {
  const inboundWorker = new Worker(QUEUE_NAMES.MESSENGER_INBOUND, handleInboundJob, {
    connection: createRedisConnection(),
    concurrency: 10,
    limiter: { max: 50, duration: 1000 },
  });

  const outboundWorker = new Worker(
    QUEUE_NAMES.MESSENGER_OUTBOUND,
    async (job) => {
      await sendPolicyCheckedOutboundMessage(job.data);
    },
    {
      connection: createRedisConnection(),
      concurrency: 5,
      limiter: { max: 20, duration: 1000 },
    }
  );

  const commentWorker = new Worker(
    QUEUE_NAMES.COMMENT_PROCESSING,
    async (job) => {
      const { pageId, payload } = job.data as {
        pageId: string;
        payload: Record<string, unknown>;
      };
      const from = payload.from as { name?: string } | undefined;
      await processCommentEvent({
        pageId,
        postId: String(payload.post_id ?? ""),
        commentId: String(payload.comment_id ?? ""),
        commenterName: from?.name,
        message: String(payload.message ?? ""),
      });
    },
    {
      connection: createRedisConnection(),
      concurrency: 3,
      limiter: { max: 10, duration: 60_000 },
    }
  );

  for (const [name, w] of [
    ["messenger-inbound", inboundWorker],
    ["messenger-outbound", outboundWorker],
    ["comment-processing", commentWorker],
  ] as const) {
    w.on("failed", async (job, err) => {
      logger.error("messenger-worker", `Job failed in ${name}`, {
        jobId: job?.id,
        error: err.message,
      });
      if (job && job.attemptsMade >= (job.opts.attempts ?? 3)) {
        await moveToDeadLetter(name, job.data as Record<string, unknown>, err.message);
      }
    });
  }

  logger.info("messenger-worker", "Messenger workers started (inbound, outbound, comment)");
  return { inboundWorker, outboundWorker, commentWorker };
}

if (require.main === module) {
  startMessengerWorkers();
}
