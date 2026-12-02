import { NextResponse } from "next/server";
import { prisma, resolveDatabaseUrl } from "@/lib/prisma";
import { redis } from "@/lib/redis";
import { getEnv } from "@/lib/env";

export async function GET(): Promise<NextResponse> {
  const env = getEnv();
  let dbHealthy = false;
  let dbError: string | undefined;
  let redisHealthy = false;
  const dbUrlConfigured = Boolean(resolveDatabaseUrl());

  try {
    await prisma.$queryRaw`SELECT 1`;
    dbHealthy = true;
  } catch (err) {
    dbHealthy = false;
    dbError = err instanceof Error ? err.message.split("\n")[0] : "Database connection failed";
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
        dbUrlConfigured,
        ...(dbError ? { dbError } : {}),
        redis: redisHealthy ? "up" : "standby",
        messengerEnabled: env.MESSENGER_ENABLED,
        commentAutomationEnabled: env.COMMENT_AUTOMATION_ENABLED,
        lazadaAffiliateEnabled: env.LAZADA_AFFILIATE_ENABLED,
        lazadaMessengerDirectApproved: env.LAZADA_MESSENGER_CHANNEL_APPROVED,
        shopeeAffiliateEnabled: env.SHOPEE_AFFILIATE_ENABLED,
        graphApiVersion: env.META_GRAPH_API_VERSION,
      },
    },
    { status: dbHealthy ? 200 : 503 }
  );
}
