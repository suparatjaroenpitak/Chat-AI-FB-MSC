import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { redis } from "@/lib/redis";
import { getEnv } from "@/lib/env";

export async function GET(): Promise<NextResponse> {
  const env = getEnv();
  let dbHealthy = false;
  let redisHealthy = false;

  try {
    await prisma.$queryRaw`SELECT 1`;
    dbHealthy = true;
  } catch {
    dbHealthy = false;
  }

  try {
    if (redis.status === "ready") {
      await redis.ping();
      redisHealthy = true;
    }
  } catch {
    redisHealthy = false;
  }

  const status = dbHealthy ? "healthy" : "degraded";
  return NextResponse.json(
    {
      status,
      service: "msc-ai-messenger-automation",
      timestamp: new Date().toISOString(),
      checks: {
        database: dbHealthy ? "up" : "down",
        redis: redisHealthy ? "up" : "standby",
        messengerEnabled: env.MESSENGER_ENABLED,
        commentAutomationEnabled: env.COMMENT_AUTOMATION_ENABLED,
        shopeeAffiliateEnabled: env.SHOPEE_AFFILIATE_ENABLED,
        graphApiVersion: env.META_GRAPH_API_VERSION,
      },
    },
    { status: dbHealthy ? 200 : 503 }
  );
}
