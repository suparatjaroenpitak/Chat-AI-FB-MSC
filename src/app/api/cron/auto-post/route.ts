import { NextRequest, NextResponse } from "next/server";
import { runAutoPagePostCron } from "@/lib/messenger/page-poster";

/**
 * GET /api/cron/auto-post
 * Triggered automatically by Vercel Cron (vercel.json) to publish scheduled Page posts.
 */
export async function GET(req: NextRequest): Promise<NextResponse> {
  const cronSecret = process.env.CRON_SECRET;
  if (cronSecret) {
    const authHeader = req.headers.get("authorization");
    if (authHeader !== `Bearer ${cronSecret}`) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
  }

  try {
    const result = await runAutoPagePostCron();
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : String(err) },
      { status: 500 }
    );
  }
}
