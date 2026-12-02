import { NextRequest, NextResponse } from "next/server";
import { ProductCategory } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { encryptSecret } from "@/lib/crypto";
import { indexKnowledgeDocument } from "@/lib/ai/rag";
import { deleteCustomerDataPdpa, recordAuditLog } from "@/lib/security/audit";
import { syncProductsFromShopeeAffiliate } from "@/lib/affiliate/shopee";
import { syncProductsFromLazadaAffiliate } from "@/lib/affiliate/lazada";

export async function GET(req: NextRequest): Promise<NextResponse> {
  const { searchParams } = new URL(req.url);
  const type = searchParams.get("type") ?? "";

  try {
    switch (type) {
      case "agents":
        return NextResponse.json({
          items: await prisma.chatbotAgent.findMany({ orderBy: { key: "asc" } }),
        });
      case "providers":
        return NextResponse.json({
          items: await prisma.aIProvider.findMany({
            select: {
              id: true,
              name: true,
              type: true,
              model: true,
              baseUrl: true,
              supportsTools: true,
              supportsVision: true,
              temperature: true,
              maxTokens: true,
              timeoutMs: true,
              isPrimary: true,
              isFallback: true,
              isActive: true,
              inputCostPer1M: true,
              outputCostPer1M: true,
            },
            orderBy: [{ isPrimary: "desc" }, { name: "asc" }],
          }),
        });
      case "prompts":
        return NextResponse.json({
          items: await prisma.aIPrompt.findMany({ orderBy: { updatedAt: "desc" } }),
        });
      case "knowledge":
        return NextResponse.json({
          items: await prisma.knowledgeDocument.findMany({
            include: { _count: { select: { chunks: true } } },
            orderBy: { updatedAt: "desc" },
          }),
        });
      case "workflows":
        return NextResponse.json({
          items: await prisma.chatbotWorkflow.findMany({
            include: { nodes: true, edges: true },
            orderBy: { updatedAt: "desc" },
          }),
        });
      case "auto-replies":
        return NextResponse.json({
          items: await prisma.autoReplyRule.findMany({ orderBy: { priority: "desc" } }),
        });
      case "pages":
        return NextResponse.json({
          items: await prisma.facebookPage.findMany({
            select: {
              id: true,
              pageId: true,
              name: true,
              graphApiVersion: true,
              isActive: true,
              messengerEnabled: true,
              commentAutoEnabled: true,
              welcomeMessage: true,
              updatedAt: true,
            },
          }),
        });
      case "comment-rules":
        return NextResponse.json({
          items: await prisma.commentAutomationRule.findMany({ orderBy: { updatedAt: "desc" } }),
        });
      case "webhook-logs":
        return NextResponse.json({
          items: await prisma.webhookEvent.findMany({ orderBy: { receivedAt: "desc" }, take: 50 }),
        });
      case "error-logs":
        return NextResponse.json({
          items: await prisma.aIUsageLog.findMany({
            where: { success: false },
            orderBy: { createdAt: "desc" },
            take: 50,
          }),
        });
      case "usage-logs":
        return NextResponse.json({
          items: await prisma.aIUsageLog.findMany({ orderBy: { createdAt: "desc" }, take: 50 }),
        });
      case "customers":
        return NextResponse.json({
          items: await prisma.messengerCustomer.findMany({
            include: { preferences: true, _count: { select: { conversations: true } } },
            orderBy: { updatedAt: "desc" },
            take: 50,
          }),
        });
      case "products":
        return NextResponse.json({
          items: await prisma.product.findMany({ orderBy: [{ category: "asc" }, { price: "asc" }] }),
        });
      case "recommendations":
        return NextResponse.json({
          items: await prisma.productRecommendation.findMany({
            include: {
              product: { select: { name: true, brand: true, price: true } },
              customer: { select: { firstName: true, psid: true } },
            },
            orderBy: { createdAt: "desc" },
            take: 50,
          }),
        });
      case "audit-logs":
        return NextResponse.json({
          items: await prisma.auditLog.findMany({ orderBy: { createdAt: "desc" }, take: 50 }),
        });
      default:
        return NextResponse.json({ error: "Unknown resource type" }, { status: 400 });
    }
  } catch (err) {
    return NextResponse.json(
      { items: [], error: err instanceof Error ? err.message : String(err) },
      { status: 200 }
    );
  }
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  const body = (await req.json()) as { type: string; data: Record<string, unknown> };

  try {
    switch (body.type) {
      case "knowledge": {
        const doc = await prisma.knowledgeDocument.create({
          data: {
            title: String(body.data.title ?? "Untitled Document"),
            sourceType: String(body.data.sourceType ?? "FAQ"),
            content: String(body.data.content ?? ""),
          },
        });
        const chunks = await indexKnowledgeDocument(doc.id);
        return NextResponse.json({ item: doc, chunksIndexed: chunks });
      }
      case "prompt": {
        const key = String(body.data.key ?? "msc_sales_master");
        const updated = await prisma.aIPrompt.upsert({
          where: { key },
          update: {
            content: String(body.data.content ?? ""),
            version: { increment: 1 },
          },
          create: {
            key,
            name: String(body.data.name ?? "System Prompt"),
            content: String(body.data.content ?? ""),
          },
        });
        await recordAuditLog({
          actorType: "USER",
          action: "UPDATE_SYSTEM_PROMPT",
          resource: "AIPrompt",
          resourceId: updated.id,
        });
        return NextResponse.json({ item: updated });
      }
      case "provider-primary": {
        const providerId = String(body.data.providerId ?? "");
        await prisma.$transaction([
          prisma.aIProvider.updateMany({ data: { isPrimary: false } }),
          prisma.aIProvider.update({ where: { id: providerId }, data: { isPrimary: true } }),
        ]);
        return NextResponse.json({ ok: true });
      }
      case "auto-reply": {
        const rule = await prisma.autoReplyRule.create({
          data: {
            name: String(body.data.name ?? "New Rule"),
            triggerType: (body.data.triggerType as "EXACT" | "CONTAINS" | "INTENT" | "REGEX") ?? "CONTAINS",
            pattern: String(body.data.pattern ?? ""),
            responseText: String(body.data.responseText ?? ""),
            priority: Number(body.data.priority ?? 10),
            isActive: true,
          },
        });
        return NextResponse.json({ item: rule });
      }
      case "page": {
        const pageId = String(body.data.pageId ?? "");
        const rawToken = String(body.data.accessToken ?? "");
        const encryptedToken = rawToken ? encryptSecret(rawToken) : "";
        const page = await prisma.facebookPage.upsert({
          where: { pageId },
          update: {
            name: String(body.data.name ?? pageId),
            ...(encryptedToken ? { encryptedAccessToken: encryptedToken } : {}),
            messengerEnabled: Boolean(body.data.messengerEnabled),
            commentAutoEnabled: Boolean(body.data.commentAutoEnabled),
          },
          create: {
            pageId,
            name: String(body.data.name ?? pageId),
            encryptedAccessToken: encryptedToken,
            messengerEnabled: Boolean(body.data.messengerEnabled),
            commentAutoEnabled: Boolean(body.data.commentAutoEnabled),
          },
        });
        return NextResponse.json({
          item: { id: page.id, pageId: page.pageId, name: page.name, messengerEnabled: page.messengerEnabled },
        });
      }
      case "workflow-save": {
        const workflowId = String(body.data.workflowId ?? "");
        const nodes = (body.data.nodes as Array<{ id: string; type?: string; position: { x: number; y: number }; data?: { label?: string; config?: Record<string, unknown> } }>) ?? [];
        const edges = (body.data.edges as Array<{ id: string; source: string; target: string; sourceHandle?: string }>) ?? [];
        const publish = Boolean(body.data.publish);

        const updated = await prisma.$transaction(async (tx) => {
          await tx.workflowNode.deleteMany({ where: { workflowId } });
          await tx.workflowEdge.deleteMany({ where: { workflowId } });

          for (const n of nodes) {
            await tx.workflowNode.create({
              data: {
                workflowId,
                nodeKey: n.id,
                type: n.type ?? "send_message",
                label: n.data?.label ?? n.type ?? "Node",
                positionX: n.position?.x ?? 0,
                positionY: n.position?.y ?? 0,
                configJson: (n.data?.config ?? {}) as object,
              },
            });
          }
          for (const e of edges) {
            await tx.workflowEdge.create({
              data: {
                workflowId,
                edgeKey: e.id,
                sourceNode: e.source,
                targetNode: e.target,
                sourceHandle: e.sourceHandle ?? null,
              },
            });
          }

          return tx.chatbotWorkflow.update({
            where: { id: workflowId },
            data: {
              status: publish ? "PUBLISHED" : "DRAFT",
              version: { increment: 1 },
              publishedAt: publish ? new Date() : undefined,
              snapshotJson: { nodes, edges } as object,
            },
          });
        });

        return NextResponse.json({ item: updated });
      }
      case "lazada-auto-sync": {
        const keyword = String(body.data.keyword ?? "โน้ตบุ๊ก");
        const category = (body.data.category as ProductCategory | undefined) ?? ProductCategory.LAPTOP;
        const limit = Number(body.data.limit ?? 6);
        const result = await syncProductsFromLazadaAffiliate({ keyword, category, limit });
        return NextResponse.json(result, { status: result.error ? 400 : 200 });
      }
      case "shopee-auto-sync": {
        const keyword = String(body.data.keyword ?? "โน้ตบุ๊ก");
        const category = (body.data.category as ProductCategory | undefined) ?? ProductCategory.LAPTOP;
        const limit = Number(body.data.limit ?? 6);
        const result = await syncProductsFromShopeeAffiliate({ keyword, category, limit });
        return NextResponse.json(result, { status: result.error ? 400 : 200 });
      }
      case "product-update": {
        const productId = String(body.data.productId ?? "");
        const updated = await prisma.product.update({
          where: { id: productId },
          data: {
            ...(typeof body.data.imageUrl === "string" && body.data.imageUrl.trim()
              ? { imageUrl: body.data.imageUrl.trim() }
              : {}),
            ...(typeof body.data.affiliateUrl === "string"
              ? { affiliateUrl: body.data.affiliateUrl.trim() || null }
              : {}),
            ...(body.data.price !== undefined && Number(body.data.price) > 0
              ? { price: Number(body.data.price), priceUpdatedAt: new Date() }
              : {}),
          },
        });
        return NextResponse.json({ item: updated });
      }
      case "pdpa-delete-customer": {
        const customerId = String(body.data.customerId ?? "");
        const res = await deleteCustomerDataPdpa(customerId);
        return NextResponse.json(res);
      }
      default:
        return NextResponse.json({ error: "Unsupported POST resource type" }, { status: 400 });
    }
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 }
    );
  }
}
