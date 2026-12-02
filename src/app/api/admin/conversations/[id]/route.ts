import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { ConversationStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { sendPolicyCheckedOutboundMessage } from "@/lib/messenger/processor";
import { resolveProductAffiliateLink } from "@/lib/affiliate/shopee";
import { publishRealtimeEvent } from "@/lib/realtime";
import { recordAuditLog } from "@/lib/security/audit";

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  const { id } = await context.params;

  const conversation = await prisma.conversation.findUnique({
    where: { id },
    include: {
      customer: { include: { preferences: true, consents: true } },
      page: { select: { pageId: true, name: true, messengerEnabled: true } },
      messages: {
        orderBy: { createdAt: "asc" },
        include: { attachments: true },
      },
      tags: true,
      assignments: {
        where: { isActive: true },
        include: { user: { select: { id: true, name: true, email: true } } },
      },
      recommendations: {
        include: { product: true },
        orderBy: { createdAt: "desc" },
        take: 10,
      },
    },
  });

  if (!conversation) {
    return NextResponse.json({ error: "Conversation not found" }, { status: 404 });
  }

  return NextResponse.json({ conversation });
}

const patchSchema = z.object({
  action: z.enum([
    "SEND_HUMAN_REPLY",
    "SEND_PRODUCT_CARD",
    "SET_STATUS",
    "UPDATE_NOTES",
    "ADD_TAG",
    "REMOVE_TAG",
    "ASSIGN_AGENT",
  ]),
  text: z.string().optional(),
  productId: z.string().optional(),
  status: z.nativeEnum(ConversationStatus).optional(),
  internalNotes: z.string().optional(),
  tag: z.string().optional(),
  userId: z.string().optional(),
});

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  const { id } = await context.params;
  const body = await req.json();
  const parsed = patchSchema.safeParse(body);

  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  const data = parsed.data;

  if (data.action === "SEND_HUMAN_REPLY" && data.text) {
    // Immediately pause AI and switch conversation to HUMAN_ACTIVE
    await prisma.conversation.update({
      where: { id },
      data: { status: ConversationStatus.HUMAN_ACTIVE, unreadCount: 0 },
    });

    const result = await sendPolicyCheckedOutboundMessage({
      conversationId: id,
      text: data.text,
      category: "HUMAN_AGENT_REPLY",
      isAiSender: false,
      senderId: data.userId ?? "staff",
    });

    await recordAuditLog({
      userId: data.userId,
      actorType: "USER",
      action: "HUMAN_AGENT_REPLY",
      resource: "Conversation",
      resourceId: id,
    });

    return NextResponse.json({ success: result.sent, result });
  }

  if (data.action === "SEND_PRODUCT_CARD" && data.productId) {
    const product = await prisma.product.findUnique({ where: { id: data.productId } });
    if (!product) {
      return NextResponse.json({ error: "Product not found" }, { status: 404 });
    }
    const aff = await resolveProductAffiliateLink(product.id, "messenger", "messenger");
    const result = await sendPolicyCheckedOutboundMessage({
      conversationId: id,
      text: `เจ้าหน้าที่แนะนำสินค้า: ${product.name} ราคา ฿${Number(product.price).toLocaleString("th-TH")}`,
      productCards: [
        {
          title: product.name.slice(0, 80),
          subtitle: `฿${Number(product.price).toLocaleString("th-TH")} | ${product.brand}`,
          imageUrl: product.imageUrl,
          defaultActionUrl: aff?.websiteUrl,
          buttons: [
            { type: "web_url", title: "ซื้อผ่าน Shopee", url: aff?.url ?? "" },
            { type: "web_url", title: "ดูรายละเอียด", url: aff?.websiteUrl ?? "" },
          ],
        },
      ],
      category: "HUMAN_AGENT_REPLY",
      isAiSender: false,
    });
    return NextResponse.json({ success: result.sent, result });
  }

  if (data.action === "SET_STATUS" && data.status) {
    const updated = await prisma.conversation.update({
      where: { id },
      data: { status: data.status },
    });
    publishRealtimeEvent({
      type: "CONVERSATION_UPDATED",
      conversationId: id,
      payload: { status: data.status },
    });
    return NextResponse.json({ conversation: updated });
  }

  if (data.action === "UPDATE_NOTES") {
    const updated = await prisma.conversation.update({
      where: { id },
      data: { internalNotes: data.internalNotes ?? "" },
    });
    return NextResponse.json({ conversation: updated });
  }

  if (data.action === "ADD_TAG" && data.tag) {
    await prisma.conversationTag.upsert({
      where: { conversationId_tag: { conversationId: id, tag: data.tag.trim() } },
      update: {},
      create: { conversationId: id, tag: data.tag.trim() },
    });
    return NextResponse.json({ ok: true });
  }

  if (data.action === "REMOVE_TAG" && data.tag) {
    await prisma.conversationTag.deleteMany({
      where: { conversationId: id, tag: data.tag.trim() },
    });
    return NextResponse.json({ ok: true });
  }

  if (data.action === "ASSIGN_AGENT" && data.userId) {
    await prisma.$transaction(async (tx) => {
      await tx.conversationAssignment.updateMany({
        where: { conversationId: id, isActive: true },
        data: { isActive: false, unassignedAt: new Date() },
      });
      await tx.conversationAssignment.create({
        data: { conversationId: id, userId: data.userId!, isActive: true },
      });
    });
    return NextResponse.json({ ok: true });
  }

  return NextResponse.json({ error: "Unsupported action" }, { status: 400 });
}
