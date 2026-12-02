import { NextRequest, NextResponse } from "next/server";
import { ConversationStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";

export async function GET(req: NextRequest): Promise<NextResponse> {
  const { searchParams } = new URL(req.url);
  const filter = searchParams.get("filter") ?? "ALL";
  const pageId = searchParams.get("pageId");

  const statusWhere =
    filter === "AI"
      ? { status: ConversationStatus.AI_ACTIVE }
      : filter === "HUMAN"
        ? { status: { in: [ConversationStatus.HUMAN_ACTIVE, ConversationStatus.HUMAN_REQUESTED] } }
        : filter === "PAUSED"
          ? { status: ConversationStatus.AI_PAUSED }
          : {};

  try {
    const conversations = await prisma.conversation.findMany({
      where: {
        ...statusWhere,
        ...(pageId ? { pageId } : {}),
      },
      include: {
        customer: {
          include: { preferences: true },
        },
        page: { select: { pageId: true, name: true } },
        tags: true,
        assignments: {
          where: { isActive: true },
          include: { user: { select: { id: true, name: true, email: true } } },
        },
        _count: { select: { messages: true, recommendations: true } },
      },
      orderBy: { updatedAt: "desc" },
      take: 50,
    });

    return NextResponse.json({ conversations });
  } catch (err) {
    return NextResponse.json(
      { conversations: [], error: err instanceof Error ? err.message : String(err) },
      { status: 200 }
    );
  }
}
