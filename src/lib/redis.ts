import Redis from "ioredis";
import { getEnv } from "./env";

const globalForRedis = globalThis as unknown as {
  redis: Redis | undefined;
};

export function createRedisConnection(): Redis {
  const { REDIS_URL } = getEnv();
  return new Redis(REDIS_URL, {
    maxRetriesPerRequest: null,
    enableReadyCheck: false,
    lazyConnect: true,
    retryStrategy(times) {
      if (times > 5) return null;
      return Math.min(times * 200, 2000);
    },
  });
}

export const redis: Redis = globalForRedis.redis ?? createRedisConnection();

if (process.env.NODE_ENV !== "production") {
  globalForRedis.redis = redis;
}

// In-memory fallback lock for environments without a running Redis server (e.g. unit tests / local simulator)
const memoryLocks = new Map<string, number>();

export async function acquireConversationLock(
  conversationId: string,
  ttlMs = 30000
): Promise<boolean> {
  const key = `msc:conv:lock:${conversationId}`;
  try {
    if (redis.status === "ready") {
      const res = await redis.set(key, Date.now().toString(), "PX", ttlMs, "NX");
      return res === "OK";
    }
  } catch {
    // Fall through to memory lock
  }
  const now = Date.now();
  const existing = memoryLocks.get(key);
  if (existing && existing > now) {
    return false;
  }
  memoryLocks.set(key, now + ttlMs);
  return true;
}

export async function releaseConversationLock(conversationId: string): Promise<void> {
  const key = `msc:conv:lock:${conversationId}`;
  try {
    if (redis.status === "ready") {
      await redis.del(key);
    }
  } catch {
    // Ignore
  }
  memoryLocks.delete(key);
}
