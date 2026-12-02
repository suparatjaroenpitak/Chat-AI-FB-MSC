import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export async function GET(): Promise<NextResponse> {
  try {
    const startOfDay = new Date();
    startOfDay.setHours(0, 0, 0, 0);

    const [
      messagesToday,
      customersToday,
      aiChats,
      humanChats,
      handoffRequests,
      totalRecommendations,
      affiliateClicksCount,
      confirmedConversions,
      approvedCommissionAgg,
      usageAgg,
      avgRespAgg,
      topProductsRaw,
      recentInboundQuestions,
    ] = await Promise.all([
      prisma.message.count({ where: { createdAt: { gte: startOfDay } } }),
      prisma.messengerCustomer.count({ where: { lastInteractionAt: { gte: startOfDay } } }),
      prisma.conversation.count({ where: { status: "AI_ACTIVE" } }),
      prisma.conversation.count({ where: { status: { in: ["HUMAN_ACTIVE", "HUMAN_REQUESTED"] } } }),
      prisma.conversation.count({ where: { status: "HUMAN_REQUESTED" } }),
      prisma.productRecommendation.count(),
      prisma.affiliateClick.count(),
      prisma.affiliateClick.count({ where: { converted: true } }),
      prisma.affiliateClick.aggregate({
        where: { converted: true },
        _sum: { approvedCommission: true },
      }),
      prisma.aIUsageLog.aggregate({
        _sum: { totalTokens: true, estimatedCostUsd: true },
      }),
      prisma.message.aggregate({
        where: { direction: "OUTBOUND", responseTimeMs: { not: null } },
        _avg: { responseTimeMs: true },
      }),
      prisma.productRecommendation.groupBy({
        by: ["productId"],
        _count: { productId: true },
        orderBy: { _count: { productId: "desc" } },
        take: 5,
      }),
      prisma.message.findMany({
        where: { direction: "INBOUND", text: { not: null } },
        orderBy: { createdAt: "desc" },
        take: 10,
        select: { text: true, detectedIntent: true, createdAt: true },
      }),
    ]);

    const totalChats = aiChats + humanChats;
    const aiResolutionRate = totalChats > 0 ? Number(((aiChats / totalChats) * 100).toFixed(1)) : 100;
    const humanHandoffRate =
      totalChats > 0 ? Number(((humanChats / totalChats) * 100).toFixed(1)) : 0;

    const productIds = topProductsRaw.map((t) => t.productId);
    const products = productIds.length
      ? await prisma.product.findMany({
          where: { id: { in: productIds } },
          select: { id: true, name: true, price: true, brand: true },
        })
      : [];
    const prodMap = new Map(products.map((p) => [p.id, p]));

    const topRecommendedProducts = topProductsRaw.map((t) => {
      const p = prodMap.get(t.productId);
      return {
        productId: t.productId,
        name: p?.name ?? "Unknown Product",
        brand: p?.brand ?? "",
        price: p ? Number(p.price) : 0,
        count: t._count.productId,
      };
    });

    return NextResponse.json({
      metrics: {
        messagesToday,
        customersToday,
        aiChats,
        humanChats,
        handoffRequests,
        avgResponseTimeMs: Math.round(avgRespAgg._avg.responseTimeMs ?? 0),
        aiResolutionRate,
        humanHandoffRate,
        totalRecommendations,
        // Strictly separate measurable clicks from confirmed report conversions
        measurableAffiliateClicks: affiliateClicksCount,
        confirmedConversionsFromReport: confirmedConversions,
        approvedCommissionThb: Number(approvedCommissionAgg._sum.approvedCommission ?? 0),
        aiTotalTokens: usageAgg._sum.totalTokens ?? 0,
        aiEstimatedCostUsd: Number((usageAgg._sum.estimatedCostUsd ?? 0).toFixed(4)),
      },
      topRecommendedProducts,
      topCustomerQuestions: recentInboundQuestions.map((q) => ({
        text: q.text,
        intent: q.detectedIntent,
        createdAt: q.createdAt,
      })),
    });
  } catch (err) {
    return NextResponse.json(
      {
        error: "Database not connected yet. Run PostgreSQL and prisma db push/seed.",
        details: err instanceof Error ? err.message : String(err),
        metrics: {
          messagesToday: 0,
          customersToday: 0,
          aiChats: 0,
          humanChats: 0,
          handoffRequests: 0,
          avgResponseTimeMs: 0,
          aiResolutionRate: 100,
          humanHandoffRate: 0,
          totalRecommendations: 0,
          measurableAffiliateClicks: 0,
          confirmedConversionsFromReport: 0,
          approvedCommissionThb: 0,
          aiTotalTokens: 0,
          aiEstimatedCostUsd: 0,
        },
        topRecommendedProducts: [],
        topCustomerQuestions: [],
      },
      { status: 200 }
    );
  }
}
