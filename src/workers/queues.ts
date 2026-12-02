import { Queue, JobsOptions } from "bullmq";
import { createRedisConnection } from "../lib/redis";
import { logger } from "../lib/logger";

export const QUEUE_NAMES = {
  MESSENGER_INBOUND: "messenger-inbound",
  MESSENGER_OUTBOUND: "messenger-outbound",
  AI_RESPONSE: "ai-response",
  PRODUCT_SEARCH: "product-search",
  AFFILIATE_LINK: "affiliate-link",
  KNOWLEDGE_INDEX: "knowledge-index",
  COMMENT_PROCESSING: "comment-processing",
  CONVERSATION_SUMMARY: "conversation-summary",
  DEAD_LETTER: "dead-letter-queue",
} as const;

export type QueueName = (typeof QUEUE_NAMES)[keyof typeof QUEUE_NAMES];

const DEFAULT_JOB_OPTIONS: JobsOptions = {
  attempts: 3,
  backoff: {
    type: "exponential",
    delay: 2000,
  },
  removeOnComplete: { count: 500 },
  removeOnFail: { count: 1000 },
};

const queueCache = new Map<QueueName, Queue>();

export function getQueue(name: QueueName): Queue {
  let q = queueCache.get(name);
  if (!q) {
    q = new Queue(name, {
      connection: createRedisConnection(),
      defaultJobOptions: DEFAULT_JOB_OPTIONS,
    });
    queueCache.set(name, q);
  }
  return q;
}

export async function enqueueJob<T extends Record<string, unknown>>(
  queueName: QueueName,
  jobName: string,
  data: T,
  opts?: { jobId?: string; delay?: number; priority?: number }
): Promise<{ queued: boolean; jobId?: string; fallbackReason?: string }> {
  try {
    const queue = getQueue(queueName);
    const job = await queue.add(jobName, data, {
      ...DEFAULT_JOB_OPTIONS,
      ...(opts?.jobId ? { jobId: opts.jobId } : {}),
      ...(opts?.delay ? { delay: opts.delay } : {}),
      ...(opts?.priority ? { priority: opts.priority } : {}),
    });
    return { queued: true, jobId: job.id };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    logger.warn("queues", `Queue enqueue failed for ${queueName}, caller may fallback`, {
      jobName,
      error: msg,
    });
    return { queued: false, fallbackReason: msg };
  }
}

export async function moveToDeadLetter(
  originalQueue: string,
  jobData: Record<string, unknown>,
  errorMessage: string
): Promise<void> {
  await enqueueJob(QUEUE_NAMES.DEAD_LETTER, `dlq:${originalQueue}`, {
    originalQueue,
    jobData,
    errorMessage,
    failedAt: new Date().toISOString(),
  });
}
