import { describe, it, expect } from "vitest";
import { ProductCategory, Product } from "@prisma/client";
import { evaluateMessagingPolicy, isOptOutMessage } from "@/lib/policy/messaging-policy";
import { routeConversation } from "@/lib/ai/agents/router";
import { checkPcCompatibility } from "@/lib/pc-builder/compatibility";
import { sanitizeAffiliateSubId, buildWebsiteProductUrl } from "@/lib/affiliate/shopee";
import { signLazadaRequest, sanitizeLazadaSubId } from "@/lib/affiliate/lazada";
import { chunkDocumentText, computeLocalEmbedding, cosineSimilarity } from "@/lib/ai/rag";
import { matchPattern } from "@/lib/workflow/engine";
import { MockMessengerAdapter } from "@/lib/messenger/client";
import { isToolAllowedForAgent } from "@/lib/ai/tools";

describe("Messaging Policy Engine", () => {
  const now = new Date("2026-12-02T12:00:00Z");

  it("allows standard response within 24-hour messaging window", () => {
    const res = evaluateMessagingPolicy({
      conversationId: "conv_1",
      conversationStatus: "AI_ACTIVE",
      lastUserInteractionAt: new Date(now.getTime() - 2 * 60 * 60 * 1000),
      isOptedOut: false,
      hasMarketingConsent: false,
      messageCategory: "STANDARD_RESPONSE",
      isAiSender: true,
      recentOutboundCountInWindow: 0,
      duplicateDetected: false,
      now,
    });
    expect(res.allowed).toBe(true);
    expect(res.messagingType).toBe("RESPONSE");
  });

  it("blocks automated and promotional messages outside 24-hour window", () => {
    const res = evaluateMessagingPolicy({
      conversationId: "conv_1",
      conversationStatus: "AI_ACTIVE",
      lastUserInteractionAt: new Date(now.getTime() - 26 * 60 * 60 * 1000),
      isOptedOut: false,
      hasMarketingConsent: true,
      messageCategory: "PROMOTIONAL",
      isAiSender: true,
      recentOutboundCountInWindow: 0,
      duplicateDetected: false,
      now,
    });
    expect(res.allowed).toBe(false);
    expect(res.blockedReason).toBe("PROMOTIONAL_OUTSIDE_24H_WINDOW");
  });

  it("blocks AI replies when user opted out or human agent has taken over", () => {
    expect(isOptOutMessage("ยกเลิกข้อความ")).toBe(true);
    expect(isOptOutMessage("STOP")).toBe(true);

    const optOut = evaluateMessagingPolicy({
      conversationId: "conv_1",
      conversationStatus: "AI_ACTIVE",
      lastUserInteractionAt: now,
      isOptedOut: true,
      hasMarketingConsent: false,
      messageCategory: "STANDARD_RESPONSE",
      isAiSender: true,
      recentOutboundCountInWindow: 0,
      duplicateDetected: false,
      now,
    });
    expect(optOut.allowed).toBe(false);
    expect(optOut.blockedReason).toBe("USER_OPTED_OUT");

    const handoff = evaluateMessagingPolicy({
      conversationId: "conv_1",
      conversationStatus: "HUMAN_ACTIVE",
      lastUserInteractionAt: now,
      isOptedOut: false,
      hasMarketingConsent: false,
      messageCategory: "STANDARD_RESPONSE",
      isAiSender: true,
      recentOutboundCountInWindow: 0,
      duplicateDetected: false,
      now,
    });
    expect(handoff.allowed).toBe(false);
    expect(handoff.blockedReason).toContain("HUMAN_ACTIVE");
  });

  it("blocks duplicate outbound messages", () => {
    const dup = evaluateMessagingPolicy({
      conversationId: "conv_1",
      conversationStatus: "AI_ACTIVE",
      lastUserInteractionAt: now,
      isOptedOut: false,
      hasMarketingConsent: false,
      messageCategory: "STANDARD_RESPONSE",
      isAiSender: true,
      recentOutboundCountInWindow: 0,
      duplicateDetected: true,
      now,
    });
    expect(dup.allowed).toBe(false);
    expect(dup.blockedReason).toBe("DUPLICATE_MESSAGE_PREVENTED");
  });
});

describe("Multi-Agent Router, PC Builder, Affiliate & RAG", () => {
  it("routes intents to the right specialized agent (01–08)", () => {
    expect(routeConversation("อยากจัดคอมงบ 30,000 บาท", false).agentKey).toBe("pc_builder");
    expect(routeConversation("มีโน้ตบุ๊กราคาไม่เกิน 20,000 บาทไหม", false).agentKey).toBe(
      "computer_sales"
    );
    expect(routeConversation("คอมเปิดไม่ติด จอฟ้า", false).agentKey).toBe("tech_support");
    expect(routeConversation("ดูสเปกจากรูปนี้ให้หน่อย", true).agentKey).toBe("image_analysis");
    expect(routeConversation("ขอคุยกับเจ้าหน้าที่", false).needsHandoff).toBe(true);
  });

  it("enforces per-agent tool RBAC permissions", () => {
    expect(isToolAllowedForAgent("pc_builder", "buildComputer")).toBe(true);
    expect(isToolAllowedForAgent("customer_service", "buildComputer")).toBe(false);
    expect(isToolAllowedForAgent("affiliate", "generateAffiliateLink")).toBe(true);
    expect(isToolAllowedForAgent("image_analysis", "generateAffiliateLink")).toBe(false);
  });

  it("detects incompatible CPU Socket, RAM DDR type, and undersized PSU", () => {
    const fakeProduct = (category: ProductCategory, specs: Record<string, unknown>): Product =>
      ({
        id: `p_${category}`,
        sku: `SKU_${category}`,
        slug: `slug-${category}`,
        name: `Test ${category}`,
        brand: "Test",
        category,
        price: 5000 as unknown as Product["price"],
        originalPrice: null,
        stockStatus: "IN_STOCK",
        imageUrl: "",
        description: "",
        specs,
        rating: 4.8,
        reviewCount: 10,
        shopName: "MSC",
        shopeeItemId: null,
        shopeeShopId: null,
        affiliateUrl: null,
        commissionRate: null,
        isActive: true,
        priceUpdatedAt: new Date(),
        createdAt: new Date(),
        updatedAt: new Date(),
      }) as Product;

    const badReport = checkPcCompatibility({
      CPU: fakeProduct(ProductCategory.CPU, { socket: "AM5", maxTurboWatts: 120 }),
      MOTHERBOARD: fakeProduct(ProductCategory.MOTHERBOARD, {
        socket: "LGA1700",
        ramType: "DDR4",
        formFactor: "ATX",
        m2Slots: 2,
      }),
      RAM: fakeProduct(ProductCategory.RAM, { ramType: "DDR5" }),
      GPU: fakeProduct(ProductCategory.GPU, { tdpWatts: 220, lengthMm: 340, recommendedPsuWatts: 650 }),
      CASE: fakeProduct(ProductCategory.CASE, {
        supportedFormFactors: ["Micro-ATX"],
        maxGpuLengthMm: 300,
      }),
      PSU: fakeProduct(ProductCategory.PSU, { wattage: 450 }),
    });

    expect(badReport.compatible).toBe(false);
    expect(badReport.errors.length).toBeGreaterThanOrEqual(4);
  });

  it("sanitizes affiliate Sub IDs and signs Lazada Open Platform requests with HMAC-SHA256", () => {
    expect(sanitizeAffiliateSubId("laptop")).toBe("laptop");
    expect(sanitizeAffiliateSubId("psid_9988776655")).toBe("messenger");
    expect(sanitizeLazadaSubId("pcbuilder")).toBe("pcbuilder");
    expect(sanitizeLazadaSubId("psid_12345")).toBe("messenger");

    const sig = signLazadaRequest(
      "/marketing/product/feed",
      { app_key: "123456", timestamp: "1700000000000", sign_method: "sha256" },
      "test_lazada_secret"
    );
    expect(sig).toMatch(/^[A-F0-9]{64}$/);

    const url = buildWebsiteProductUrl("asus-vivobook-15", "laptop");
    expect(url).toContain("/products/asus-vivobook-15");
    expect(url).not.toContain("psid");
  });

  it("chunks knowledge documents and scores semantic similarity", () => {
    const chunks = chunkDocumentText("A".repeat(1500), 700, 100);
    expect(chunks.length).toBeGreaterThanOrEqual(2);

    const v1 = computeLocalEmbedding("RTX 4060 Ti 16GB สำหรับงาน AI และ Blender");
    const v2 = computeLocalEmbedding("การ์ดจอ RTX 4060 Ti งาน AI Blender");
    const v3 = computeLocalEmbedding("นโยบายการส่งเคลมสินค้าและรับประกัน");
    expect(cosineSimilarity(v1, v2)).toBeGreaterThan(cosineSimilarity(v1, v3));
  });

  it("evaluates auto-reply rules and simulates outbound messages safely via MockMessengerAdapter", async () => {
    expect(matchPattern("ขอพิกัดโน้ตบุ๊ก", "พิกัด", "CONTAINS")).toBe(true);
    expect(matchPattern("GET_STARTED", "GET_STARTED", "EXACT")).toBe(true);
    expect(matchPattern("งบ 25000 บาท", "งบ\\s*\\d+", "REGEX")).toBe(true);

    const mock = new MockMessengerAdapter();
    const res = await mock.sendText("PSID_TEST", "สวัสดีครับ");
    expect(res.success).toBe(true);
    expect(res.mode).toBe("SIMULATOR_MOCK");
    expect(mock.sentPayloads).toHaveLength(1);
  });
});
