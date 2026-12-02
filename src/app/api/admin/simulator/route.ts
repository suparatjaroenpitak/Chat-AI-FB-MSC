import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { processInboundMessage } from "@/lib/messenger/processor";

const simulatorSchema = z.object({
  pageId: z.string().default("SIMULATOR_PAGE_001"),
  psid: z.string().default("SIM_USER_001"),
  senderName: z.string().default("ลูกค้าทดสอบ (Simulator)"),
  text: z.string().min(1).max(2000),
  imageUrls: z.array(z.string().url()).optional(),
});

/**
 * POST /api/admin/simulator
 * Tests the complete AI Messenger Automation pipeline (Prompt Guard, Policy Engine,
 * Multi-Agent Router, Product Search, PC Builder, RAG, Affiliate Links, Handoff)
 * without sending any message to real Facebook.
 */
export async function POST(req: NextRequest): Promise<NextResponse> {
  const body = await req.json();
  const parsed = simulatorSchema.safeParse(body);

  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  try {
    const result = await processInboundMessage({
      pageId: parsed.data.pageId,
      psid: parsed.data.psid,
      senderName: parsed.data.senderName,
      text: parsed.data.text,
      imageUrls: parsed.data.imageUrls,
      runAiImmediately: true,
    });

    return NextResponse.json({
      mode: "SIMULATOR_MOCK",
      conversationId: result.conversationId,
      customerId: result.customerId,
      messageId: result.messageId,
      aiReply: result.aiReply,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 }
    );
  }
}
