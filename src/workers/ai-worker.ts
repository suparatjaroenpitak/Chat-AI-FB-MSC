import { Worker } from "bullmq";
import { createRedisConnection } from "../lib/redis";
import { QUEUE_NAMES, moveToDeadLetter } from "./queues";
import { runAiReplyWithLock } from "../lib/messenger/processor";
import { indexKnowledgeDocument } from "../lib/ai/rag";
import { saveConversationSummary } from "../lib/ai/memory";
import { prisma } from "../lib/prisma";
import { logger } from "../lib/logger";

export function startAiWorkers() {
  const aiResponseWorker = new Worker(
    QUEUE_NAMES.AI_RESPONSE,
    async (job) => {
      await runAiReplyWithLock(job.data);
    },
    {
      connection: createRedisConnection(),
      concurrency: 5,
      limiter: { max: 30, duration: 60_000 },
    }
  );

  const knowledgeIndexWorker = new Worker(
    QUEUE_NAMES.KNOWLEDGE_INDEX,
    async (job) => {
      const { documentId } = job.data as { documentId: string };
      const chunkCount = await indexKnowledgeDocument(documentId);
      logger.info("ai-worker", "Indexed knowledge document", { documentId, chunkCount });
    },
    {
      connection: createRedisConnection(),
      concurrency: 2,
    }
  );

  const summaryWorker = new Worker(
    QUEUE_NAMES.CONVERSATION_SUMMARY,
    async (job) => {
      const { conversationId } = job.data as { conversationId: string };
      const msgs = await prisma.message.findMany({
        where: { conversationId },
        orderBy: { createdAt: "desc" },
        take: 12,
      });
      const summary = msgs
        .reverse()
        .map((m) => `${m.senderType}: ${(m.text ?? "").slice(0, 80)}`)
        .join(" | ");
      await saveConversationSummary(conversationId, summary.slice(0, 800), ["chat_summary"]);
    },
    {
      connection: createRedisConnection(),
      concurrency: 3,
    }
  );

  for (const [name, w] of [
    ["ai-response", aiResponseWorker],
    ["knowledge-index", knowledgeIndexWorker],
    ["conversation-summary", summaryWorker],
  ] as const) {
    w.on("failed", async (job, err) => {
      logger.error("ai-worker", `Job failed in ${name}`, {
        jobId: job?.id,
        error: err.message,
      });
      if (job && job.attemptsMade >= (job.opts.attempts ?? 3)) {
        await moveToDeadLetter(name, job.data as Record<string, unknown>, err.message);
      }
    });
  }

  logger.info("ai-worker", "AI workers started (ai-response, knowledge-index, conversation-summary)");
  return { aiResponseWorker, knowledgeIndexWorker, summaryWorker };
}

if (require.main === module) {
  startAiWorkers();
}
