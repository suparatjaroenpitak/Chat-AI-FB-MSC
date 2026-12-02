import { redis } from "./redis";

const memoryBuckets = new Map<string, { count: number; resetAt: number }>();

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  resetAt: number;
}

export async function checkRateLimit(
  key: string,
  limit: number,
  windowMs: number
): Promise<RateLimitResult> {
  const redisKey = `msc:rl:${key}`;
  const now = Date.now();

  try {
    if (redis.status === "ready") {
      const count = await redis.incr(redisKey);
      if (count === 1) {
        await redis.pexpire(redisKey, windowMs);
      }
      const ttl = await redis.pttl(redisKey);
      return {
        allowed: count <= limit,
        remaining: Math.max(0, limit - count),
        resetAt: now + (ttl > 0 ? ttl : windowMs),
      };
    }
  } catch {
    // Fallback to in-memory limiter
  }

  const entry = memoryBuckets.get(redisKey);
  if (!entry || entry.resetAt <= now) {
    memoryBuckets.set(redisKey, { count: 1, resetAt: now + windowMs });
    return { allowed: true, remaining: limit - 1, resetAt: now + windowMs };
  }

  entry.count += 1;
  return {
    allowed: entry.count <= limit,
    remaining: Math.max(0, limit - entry.count),
    resetAt: entry.resetAt,
  };
}
