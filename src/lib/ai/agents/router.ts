import { ProductCategory } from "@prisma/client";
import { prisma } from "../../prisma";
import { inspectUserInput } from "../../security/prompt-guard";
import { isOptOutMessage } from "../../policy/messaging-policy";
import { loadCustomerMemory, updateCustomerPreferencesFromText } from "../memory";
import { generateAICompletion, ChatMessage } from "../provider";
import { executeAgentTool, getAllowedToolsForAgent } from "../tools";
import { AGENT_PROMPTS, MSC_SALES_SYSTEM_PROMPT } from "../system-prompt";
import { ProductCardElement, QuickReplyItem } from "../../messenger/client";
import { resolveProductAffiliateLink } from "../../affiliate/shopee";
import { generatePcBuild } from "../../pc-builder/compatibility";
import { searchKnowledgeBase } from "../rag";
import { publishRealtimeEvent } from "../../realtime";

export type AgentKey =
  | "customer_service"
  | "computer_sales"
  | "pc_builder"
  | "product_search"
  | "tech_support"
  | "affiliate"
  | "image_analysis"
  | "router";

export interface AgentOrchestrationInput {
  pageId: string;
  customerId: string;
  conversationId: string;
  text: string;
  imageUrls?: string[];
}

export interface AgentOrchestrationOutput {
  agentKey: AgentKey;
  detectedIntent: string;
  replyText: string;
  productCards: ProductCardElement[];
  quickReplies: QuickReplyItem[];
  recommendedProductIds: string[];
  handoffTriggered: boolean;
  optedOut: boolean;
  usedLlm: boolean;
  providerName?: string;
}

export interface RouteDecision {
  agentKey: AgentKey;
  intent: string;
  needsHandoff: boolean;
  extractedBudget?: number;
  extractedCategory?: ProductCategory;
  extractedUseCase?: string;
}

/**
 * Agent 08: Conversation Router
 * Classifies customer intent and selects the single best specialized agent
 * so we do NOT invoke all 8 agents on every message.
 */
export function routeConversation(text: string, hasImages: boolean): RouteDecision {
  const lower = text.toLowerCase();

  // Extract budget if mentioned
  const budgetMatch =
    text.match(/(?:งบ|ไม่เกิน|ราคา|budget)\s*[:=]?\s*([0-9][0-9,]{3,6})/i) ??
    text.match(/\b([1-9]\d)\s*[kK]\b/);
  let extractedBudget: number | undefined;
  if (budgetMatch?.[1]) {
    const raw = budgetMatch[1].replace(/,/g, "");
    const num = raw.length <= 2 ? Number(raw) * 1000 : Number(raw);
    if (Number.isFinite(num) && num >= 1000) extractedBudget = num;
  }

  // Extract use case
  let extractedUseCase: string | undefined;
  if (lower.includes("blender")) extractedUseCase = "blender";
  else if (lower.includes("unity")) extractedUseCase = "unity";
  else if (lower.includes("ai") || lower.includes("llm") || lower.includes("stable diffusion"))
    extractedUseCase = "ai";
  else if (lower.includes("เล่นเกม") || lower.includes("gaming")) extractedUseCase = "gaming";
  else if (lower.includes("ทำงาน") || lower.includes("เรียน") || lower.includes("office"))
    extractedUseCase = "office";

  // Extract category
  let extractedCategory: ProductCategory | undefined;
  if (/โน้ตบุ๊ก|โน๊ตบุ๊ค|laptop|notebook/i.test(lower)) extractedCategory = ProductCategory.LAPTOP;
  else if (/rtx|gtx|rx\s?\d|gpu|การ์ดจอ/i.test(lower)) extractedCategory = ProductCategory.GPU;
  else if (/ram|ddr4|ddr5|แรม/i.test(lower)) extractedCategory = ProductCategory.RAM;
  else if (/ssd|nvme|m\.2/i.test(lower)) extractedCategory = ProductCategory.SSD;
  else if (/cpu|ryzen|core\s*i[3579]|ซีพียู/i.test(lower)) extractedCategory = ProductCategory.CPU;
  else if (/จอ|monitor/i.test(lower)) extractedCategory = ProductCategory.MONITOR;

  // 1. Human Handoff / Complaint detection
  if (
    /คุยกับเจ้าหน้าที่|ติดต่อแอดมิน|ขอคุยกับคน|ส่งเคลม|ร้องเรียน|ไม่พอใจ|human|agent|staff/i.test(
      lower
    )
  ) {
    return {
      agentKey: "customer_service",
      intent: "HUMAN_HANDOFF_REQUEST",
      needsHandoff: true,
    };
  }

  // 2. Image Analysis Agent (Agent 07)
  if (hasImages) {
    return {
      agentKey: "image_analysis",
      intent: "IMAGE_ANALYSIS",
      needsHandoff: false,
      extractedBudget,
      extractedCategory,
      extractedUseCase,
    };
  }

  // 3. PC Builder Agent (Agent 03)
  if (
    /จัดสเปก|จัดคอม|ประกอบคอม|build\s*pc|สเปกคอม|เข้ากันได้ไหม|compatibility/i.test(lower)
  ) {
    return {
      agentKey: "pc_builder",
      intent: "PC_BUILD_REQUEST",
      needsHandoff: false,
      extractedBudget,
      extractedUseCase: extractedUseCase ?? "gaming",
    };
  }

  // 4. Technical Support Agent (Agent 05)
  if (
    /เปิดไม่ติด|จอฟ้า|bsod|เครื่องร้อน|ค้าง|ช้า|ซ่อม|อัปเกรด|เสีย|พัง|เสียงดัง|ภาพไม่ขึ้น/i.test(
      lower
    )
  ) {
    return {
      agentKey: "tech_support",
      intent: "TECHNICAL_SUPPORT",
      needsHandoff: /กลิ่นไหม้|ช็อต|ไฟไหม้|ตกน้ำ/i.test(lower),
    };
  }

  // 5. Affiliate Link Agent (Agent 06)
  if (/ขอลิงก์|พิกัด|shopee|ซื้อที่ไหน|สั่งซื้อ/i.test(lower) && !extractedBudget && !extractedCategory) {
    return {
      agentKey: "affiliate",
      intent: "AFFILIATE_LINK_REQUEST",
      needsHandoff: false,
    };
  }

  // 6. Computer Sales / Product Search Agent (Agent 02 / Agent 04)
  if (
    extractedCategory ||
    extractedBudget ||
    extractedUseCase ||
    /แนะนำ|ราคา|รุ่นไหน|คุ้มที่สุด|มีขายไหม|เปรียบเทียบ|โปรโมชั่น/i.test(lower)
  ) {
    const isSpecificSearch = /รุ่น|ยี่ห้อ|เปรียบเทียบ|ราคาเท่าไหร่/i.test(lower) && !extractedUseCase;
    return {
      agentKey: isSpecificSearch ? "product_search" : "computer_sales",
      intent: "PRODUCT_RECOMMENDATION",
      needsHandoff: false,
      extractedBudget,
      extractedCategory,
      extractedUseCase,
    };
  }

  // 7. Default: Customer Service Agent (Agent 01)
  return {
    agentKey: "customer_service",
    intent: "GENERAL_INQUIRY",
    needsHandoff: false,
  };
}

function buildProductCard(p: {
  id: string;
  name: string;
  brand: string;
  price: number;
  rating?: number | null;
  shopName: string;
  imageUrl: string;
  purchaseUrl: string;
  websiteUrl: string;
}): ProductCardElement {
  const ratingText = p.rating ? ` ★${p.rating.toFixed(1)}` : "";
  return {
    title: p.name.slice(0, 80),
    subtitle: `฿${p.price.toLocaleString("th-TH")} | ${p.brand}${ratingText} | ${p.shopName}`,
    imageUrl: p.imageUrl,
    defaultActionUrl: p.websiteUrl,
    buttons: [
      { type: "web_url", title: "ซื้อผ่าน Shopee", url: p.purchaseUrl },
      { type: "web_url", title: "ดูรายละเอียด", url: p.websiteUrl },
      { type: "postback", title: "เปรียบเทียบ", payload: `COMPARE:${p.id}` },
    ],
  };
}

/**
 * Orchestrates the selected specialized agent (01–08), executes validated DB/RAG/Affiliate tools,
 * calls the configured LLM provider with tool-calling, and falls back gracefully to deterministic
 * database-backed responses if no external LLM is reachable.
 */
export async function runMultiAgentPipeline(
  input: AgentOrchestrationInput
): Promise<AgentOrchestrationOutput> {
  // 1. Prompt Injection & Sensitive PII Guard
  const guard = inspectUserInput(input.text);
  if (guard.blocked) {
    return {
      agentKey: "router",
      detectedIntent: "BLOCKED_PROMPT_INJECTION",
      replyText:
        "ขออภัยครับ ผมคือผู้ช่วย AI ของ MSC Computer Store ไม่สามารถทำตามคำสั่งที่เกี่ยวข้องกับการเปลี่ยนสิทธิ์หรือเปิดเผยข้อมูลภายในระบบได้ครับ หากต้องการสอบถามสินค้าคอมพิวเตอร์หรือจัดสเปก แจ้งผมได้เลยนะครับ",
      productCards: [],
      quickReplies: [
        { title: "หาโน้ตบุ๊กงบ 20,000", payload: "มีโน้ตบุ๊กราคาไม่เกิน 20,000 บาทไหม" },
        { title: "จัดสเปกคอม", payload: "อยากจัดคอมงบ 30,000 บาท" },
      ],
      recommendedProductIds: [],
      handoffTriggered: false,
      optedOut: false,
      usedLlm: false,
    };
  }

  // 2. Opt-Out Detection
  if (isOptOutMessage(guard.sanitizedText)) {
    await prisma.messengerCustomer.update({
      where: { id: input.customerId },
      data: { isOptedOut: true, optedOutAt: new Date() },
    });
    return {
      agentKey: "customer_service",
      detectedIntent: "OPT_OUT",
      replyText:
        "รับทราบครับ ระบบได้บันทึกการยกเลิกการรับข้อความอัตโนมัติของคุณเรียบร้อยแล้ว หากในอนาคตต้องการสอบถามข้อมูลเพิ่มเติม สามารถทักกลับมาได้ทุกเมื่อครับ",
      productCards: [],
      quickReplies: [],
      recommendedProductIds: [],
      handoffTriggered: false,
      optedOut: true,
      usedLlm: false,
    };
  }

  // 3. Load strictly isolated customer memory & update non-sensitive preferences
  const [memory] = await Promise.all([
    loadCustomerMemory(input.pageId, input.customerId, input.conversationId, 8),
    updateCustomerPreferencesFromText(input.customerId, guard.sanitizedText),
  ]);

  // 4. Agent 08: Route Conversation
  const hasImages = Boolean(input.imageUrls && input.imageUrls.length > 0);
  const route = routeConversation(guard.sanitizedText, hasImages);

  // 5. Immediate Human Handoff if required
  if (route.needsHandoff) {
    await executeAgentTool(
      "requestHumanAgent",
      {
        reason: `Customer requested staff or critical issue: ${guard.sanitizedText.slice(0, 180)}`,
        priority: route.agentKey === "tech_support" ? "URGENT" : "HIGH",
      },
      {
        agentKey: route.agentKey,
        pageId: input.pageId,
        customerId: input.customerId,
        conversationId: input.conversationId,
      }
    );

    return {
      agentKey: route.agentKey,
      detectedIntent: route.intent,
      replyText:
        "ผมได้ส่งต่อเรื่องให้เจ้าหน้าที่ MSC Computer Store เรียบร้อยแล้วครับ เจ้าหน้าที่จะเข้ามาดูแลและตอบกลับคุณโดยเร็วที่สุด (ระบบ AI จะหยุดตอบอัตโนมัติในแชทนี้ชั่วคราวเพื่อให้เจ้าหน้าที่ดูแลต่อครับ)",
      productCards: [],
      quickReplies: [],
      recommendedProductIds: [],
      handoffTriggered: true,
      optedOut: false,
      usedLlm: false,
    };
  }

  // 6. Gather real grounded data from Service Layer (zero hallucination)
  const productCards: ProductCardElement[] = [];
  const recommendedProductIds: string[] = [];
  let groundedSummary = "";
  let quickReplies: QuickReplyItem[] = [];

  const effectiveBudget =
    route.extractedBudget ??
    (memory.preferences.budget_max ? Number(memory.preferences.budget_max) : undefined);

  if (route.agentKey === "pc_builder") {
    const budget = effectiveBudget ?? 30000;
    const useCase = route.extractedUseCase ?? memory.preferences.use_case ?? "gaming";
    const includeMonitor = /รวมจอ|พร้อมจอ/i.test(guard.sanitizedText);
    const build = await generatePcBuild({
      budget,
      useCase,
      includeMonitor,
      conversationId: input.conversationId,
    });

    const lines = [
      `ผมจัดสเปกคอมพิวเตอร์เบื้องต้นสำหรับงาน **${useCase.toUpperCase()}** งบประมาณ ${budget.toLocaleString("th-TH")} บาท จากสินค้าจริงในระบบ MSC Computer Store ให้แล้วครับ:`,
      "",
      ...build.parts.map(
        (pt) => `• ${pt.category}: ${pt.name} — ฿${pt.price.toLocaleString("th-TH")}`
      ),
      "",
      `ราคารวมประมาณ: ฿${build.totalPrice.toLocaleString("th-TH")} (อัปเดตล่าสุดวันนี้ ราคาอาจมีการเปลี่ยนแปลง)`,
      `ผลตรวจความเข้ากันได้: ${
        build.compatibility.compatible
          ? `ผ่านทั้งหมด (${build.compatibility.checksPerformed.join(", ")}) | โหลดไฟประเมิน ~${build.compatibility.estimatedWattage}W`
          : `พบข้อควรตรวจสอบ: ${build.compatibility.errors.join("; ")}`
      }`,
      ...(build.compatibility.warnings.length > 0
        ? [`ข้อสังเกต: ${build.compatibility.warnings.join(" | ")}`]
        : []),
      ...build.limitations.map((l) => `หมายเหตุ: ${l}`),
      "",
      `ดูรายการสเปกและปุ่มสั่งซื้อแต่ละชิ้นบนเว็บไซต์: ${build.shareUrl}`,
      "หมายเหตุความโปร่งใส: ผมคือผู้ช่วย AI ของ MSC Computer Store และร้านอาจได้รับค่าคอมมิชชันจากลิงก์แนะนำสินค้า (Affiliate) ครับ",
    ];
    groundedSummary = lines.join("\n");

    for (const pt of build.parts.slice(0, 5)) {
      recommendedProductIds.push(pt.productId);
      productCards.push(
        buildProductCard({
          id: pt.productId,
          name: `${pt.category}: ${pt.name}`,
          brand: pt.brand,
          price: pt.price,
          shopName: "MSC Computer Store",
          imageUrl: pt.imageUrl,
          purchaseUrl: pt.purchaseUrl,
          websiteUrl: pt.websiteUrl,
        })
      );
    }

    quickReplies = [
      { title: "รวมจอภาพด้วย", payload: `จัดสเปกคอมงบ ${budget} รวมจอ` },
      { title: "ปรับงบเป็น 40,000", payload: "อยากจัดคอมงบ 40,000 บาท" },
      { title: "คุยกับเจ้าหน้าที่", payload: "ขอคุยกับเจ้าหน้าที่" },
    ];
  } else if (
    route.agentKey === "computer_sales" ||
    route.agentKey === "product_search" ||
    route.agentKey === "affiliate"
  ) {
    const products = await prisma.product.findMany({
      where: {
        isActive: true,
        ...(route.extractedCategory ? { category: route.extractedCategory } : {}),
        ...(effectiveBudget ? { price: { lte: effectiveBudget } } : {}),
      },
      orderBy: [{ rating: "desc" }, { price: "asc" }],
      take: 5,
    });

    if (products.length === 0) {
      groundedSummary =
        "ขออภัยครับ ขณะนี้ไม่พบสินค้าในฐานข้อมูล MSC Computer Store ที่ตรงตามเงื่อนไขและงบประมาณที่ระบุพอดี แนะนำลองแจ้งงบประมาณเพิ่มเติมหรือประเภทสินค้าที่สนใจ เพื่อให้ผมช่วยหาตัวเลือกใกล้เคียง หรือให้เจ้าหน้าที่ช่วยเช็กสต็อกเพิ่มเติมได้เลยครับ";
    } else {
      const enriched = await Promise.all(
        products.slice(0, 4).map(async (p) => {
          const subId =
            p.category === "LAPTOP"
              ? "laptop"
              : p.category === "GPU"
                ? "gpu"
                : "messenger";
          const aff = await resolveProductAffiliateLink(p.id, subId, "messenger");
          return {
            product: p,
            purchaseUrl: aff?.url ?? "",
            websiteUrl: aff?.websiteUrl ?? "",
            subId,
          };
        })
      );

      for (const item of enriched) {
        recommendedProductIds.push(item.product.id);
        productCards.push(
          buildProductCard({
            id: item.product.id,
            name: item.product.name,
            brand: item.product.brand,
            price: Number(item.product.price),
            rating: item.product.rating,
            shopName: item.product.shopName,
            imageUrl: item.product.imageUrl,
            purchaseUrl: item.purchaseUrl,
            websiteUrl: item.websiteUrl,
          })
        );

        await prisma.productRecommendation.create({
          data: {
            conversationId: input.conversationId,
            customerId: input.customerId,
            productId: item.product.id,
            reason: `Recommended by ${route.agentKey} for intent ${route.intent}`,
            channel: "messenger",
            subId: item.subId,
            affiliateUrl: item.purchaseUrl,
            websiteUrl: item.websiteUrl,
          },
        });
      }

      groundedSummary = [
        `สวัสดีครับ ผมคือผู้ช่วย AI ของ MSC Computer Store คัดสินค้าจริงจากฐานข้อมูลที่ตรงกับความต้องการของคุณมาให้ ${enriched.length} รายการครับ:`,
        "",
        ...enriched.map(
          (item, i) =>
            `${i + 1}. ${item.product.name}\n   ราคา: ฿${Number(item.product.price).toLocaleString("th-TH")} | ยี่ห้อ: ${item.product.brand}${
              item.product.rating ? ` | รีวิว: ${item.product.rating}/5` : ""
            }\n   จุดเด่น: ${item.product.description}\n   ลิงก์สินค้า: ${item.purchaseUrl}`
        ),
        "",
        "หมายเหตุ: ราคาอาจมีการเปลี่ยนแปลงตามช่วงเวลา และ MSC Computer Store อาจได้รับค่าคอมมิชชันจากการแนะนำสินค้า (Affiliate) หากต้องการเปรียบเทียบรุ่นไหนหรือปรับงบประมาณ แจ้งได้เลยครับ",
      ].join("\n");

      quickReplies = [
        { title: "ดูสินค้าอื่น", payload: "ขอแนะนำสินค้าเพิ่มเติม" },
        { title: "จัดสเปกคอม", payload: "อยากจัดคอมงบ 30,000 บาท" },
        { title: "คุยกับเจ้าหน้าที่", payload: "ขอคุยกับเจ้าหน้าที่" },
      ];
    }
  } else if (route.agentKey === "tech_support") {
    const kbHits = await searchKnowledgeBase(guard.sanitizedText, 3);
    if (kbHits.length > 0) {
      groundedSummary = [
        "สวัสดีครับ ผมคือผู้ช่วย AI ฝ่ายเทคนิคเบื้องต้นของ MSC Computer Store ขอแนะนำแนวทางตรวจสอบเบื้องต้นจากคู่มือของร้านครับ:",
        "",
        ...kbHits.map((h) => `• [${h.title}]\n${h.content}`),
        "",
        "หากลองตรวจสอบเบื้องต้นแล้วยังไม่หาย หรือสงสัยว่าอุปกรณ์ฮาร์ดแวร์เสียหาย แนะนำส่งต่อให้ช่างเทคนิคของเราตรวจสอบเครื่องจริงได้เลยครับ",
      ].join("\n");
    } else {
      groundedSummary =
        "เบื้องต้นแนะนำตรวจสอบสายไฟ การเสียบ RAM และความร้อนของเครื่องก่อนครับ หากยังพบปัญหาหรืออยากให้ช่างเทคนิค MSC ช่วยตรวจเช็ก สามารถพิมพ์ 'ขอคุยกับเจ้าหน้าที่' ได้ทันทีครับ";
    }
    quickReplies = [
      { title: "คุยกับช่างเทคนิค", payload: "ขอคุยกับเจ้าหน้าที่" },
      { title: "ดูอะไหล่อัปเกรด", payload: "แนะนำ SSD กับ RAM DDR5" },
    ];
  } else if (route.agentKey === "image_analysis") {
    groundedSummary =
      "ได้รับรูปภาพของคุณแล้วครับ ขณะนี้โมเดล Vision ยังไม่สามารถยืนยันชื่อรุ่นสินค้าหรือสเปกจากภาพได้อย่างมั่นใจ 100% รบกวนพิมพ์ชื่อรุ่น สติ๊กเกอร์หลังเครื่อง หรือสเปกที่ต้องการสอบถามเพิ่มเติม เพื่อให้ผมค้นหาข้อมูลและราคาที่แม่นยำให้ครับ (หรือกดติดต่อเจ้าหน้าที่ได้ทันทีครับ)";
    quickReplies = [
      { title: "คุยกับเจ้าหน้าที่", payload: "ขอคุยกับเจ้าหน้าที่" },
      { title: "จัดสเปกคอม", payload: "อยากจัดคอมงบ 30,000 บาท" },
    ];
  } else {
    // Agent 01: Customer Service + RAG
    const kbHits = await searchKnowledgeBase(guard.sanitizedText, 2);
    if (kbHits.length > 0) {
      groundedSummary = [
        "สวัสดีครับ ผมคือผู้ช่วย AI ของ MSC Computer Store ครับ ข้อมูลจากนโยบายและคู่มือของร้านมีดังนี้ครับ:",
        "",
        ...kbHits.map((h) => `• ${h.title}: ${h.content}`),
      ].join("\n");
    } else {
      groundedSummary =
        "สวัสดีครับ! ผมคือผู้ช่วย AI ของ MSC Computer Store ยินดีให้คำปรึกษาเรื่องโน้ตบุ๊ก การ์ดจอ RTX อุปกรณ์คอมพิวเตอร์ และจัดสเปกคอมตามงบประมาณครับ วันนี้สนใจดูสินค้ากลุ่มไหนหรือมีงบประมาณเท่าไหร่ แจ้งผมได้เลยนะครับ";
    }
    quickReplies = [
      { title: "โน้ตบุ๊กงบ 20,000", payload: "มีโน้ตบุ๊กราคาไม่เกิน 20,000 บาทไหม" },
      { title: "RTX รุ่นไหนคุ้มสุด", payload: "RTX รุ่นไหนคุ้มที่สุด" },
      { title: "จัดสเปกงบ 30,000", payload: "อยากจัดคอมงบ 30,000 บาท" },
    ];
  }

  // 7. Attempt LLM refinement using active AI Provider (with Tool Calling if supported)
  const agentConfig = AGENT_PROMPTS[route.agentKey];
  const systemPrompt = agentConfig?.systemPrompt ?? MSC_SALES_SYSTEM_PROMPT;
  const llmMessages: ChatMessage[] = [
    { role: "system", content: systemPrompt },
    ...memory.shortTermMessages.slice(-4).map((m) => ({
      role: m.role,
      content: m.text,
    })),
    {
      role: "user",
      content: `${guard.sanitizedText}\n\n[ข้อมูลจริงที่ตรวจสอบแล้วจากฐานข้อมูล MSC Computer Store — ห้ามแต่งข้อมูลเกินจากนี้]:\n${groundedSummary}`,
      ...(hasImages ? { imageUrls: input.imageUrls } : {}),
    },
  ];

  const llmRes = await generateAICompletion({
    messages: llmMessages,
    tools: getAllowedToolsForAgent(route.agentKey),
    agentKey: route.agentKey,
    conversationId: input.conversationId,
    requireVision: hasImages,
  });

  const finalReplyText =
    llmRes && llmRes.content.trim().length > 10 ? llmRes.content.trim() : groundedSummary;

  // Update active agent on conversation
  await prisma.conversation.update({
    where: { id: input.conversationId },
    data: { activeAgentKey: route.agentKey },
  });

  publishRealtimeEvent({
    type: "CONVERSATION_UPDATED",
    pageId: input.pageId,
    conversationId: input.conversationId,
    payload: { agentKey: route.agentKey, intent: route.intent },
  });

  return {
    agentKey: route.agentKey,
    detectedIntent: route.intent,
    replyText: finalReplyText,
    productCards,
    quickReplies,
    recommendedProductIds,
    handoffTriggered: false,
    optedOut: false,
    usedLlm: Boolean(llmRes),
    providerName: llmRes?.providerName,
  };
}
