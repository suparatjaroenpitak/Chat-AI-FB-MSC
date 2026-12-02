import { prisma } from "../prisma";

export interface CustomerMemoryContext {
  pageId: string;
  customerId: string;
  psid: string;
  shortTermMessages: Array<{
    role: "user" | "assistant";
    text: string;
    createdAt: Date;
  }>;
  preferences: Record<string, string>;
  latestSummary?: string;
  recentRecommendedProductIds: string[];
}

/**
 * Loads customer memory strictly scoped by (pageId, customerId)
 * to guarantee zero cross-customer or cross-page data leakage.
 */
export async function loadCustomerMemory(
  pageId: string,
  customerId: string,
  conversationId: string,
  shortTermLimit = 10
): Promise<CustomerMemoryContext> {
  const customer = await prisma.messengerCustomer.findFirst({
    where: { id: customerId, pageId },
    include: {
      preferences: true,
    },
  });

  if (!customer) {
    throw new Error("Customer isolation violation: customer does not belong to this page");
  }

  const [messages, summary, recommendations] = await Promise.all([
    prisma.message.findMany({
      where: {
        conversationId,
        conversation: { pageId, customerId },
      },
      orderBy: { createdAt: "desc" },
      take: shortTermLimit,
    }),
    prisma.conversationSummary.findFirst({
      where: {
        conversationId,
        conversation: { pageId, customerId },
      },
      orderBy: { createdAt: "desc" },
    }),
    prisma.productRecommendation.findMany({
      where: { customerId, conversation: { pageId } },
      orderBy: { createdAt: "desc" },
      take: 8,
      select: { productId: true },
    }),
  ]);

  const preferences: Record<string, string> = {};
  for (const pref of customer.preferences) {
    preferences[pref.key] = pref.value;
  }

  return {
    pageId,
    customerId,
    psid: customer.psid,
    shortTermMessages: messages
      .reverse()
      .filter((m) => Boolean(m.text))
      .map((m) => ({
        role: m.direction === "INBOUND" ? "user" : "assistant",
        text: m.text ?? "",
        createdAt: m.createdAt,
      })),
    preferences,
    latestSummary: summary?.summary,
    recentRecommendedProductIds: recommendations.map((r) => r.productId),
  };
}

/**
 * Extracts and persists non-sensitive preferences (budget, use case, preferred brand)
 * from customer messages. Never stores passwords, card numbers, or national IDs.
 */
export async function updateCustomerPreferencesFromText(
  customerId: string,
  text: string
): Promise<Record<string, string>> {
  const updates: Record<string, string> = {};

  // Detect Thai/English budget e.g., "งบ 30,000", "ไม่เกิน 20000", "30k"
  const budgetMatch =
    text.match(/(?:งบ|ไม่เกิน|ราคา|budget)\s*[:=]?\s*([0-9][0-9,]{3,6})/i) ??
    text.match(/\b([1-9]\d)\s*[kK]\b/);

  if (budgetMatch?.[1]) {
    const raw = budgetMatch[1].replace(/,/g, "");
    const num = raw.length <= 2 ? Number(raw) * 1000 : Number(raw);
    if (Number.isFinite(num) && num >= 1000 && num <= 500000) {
      updates.budget_max = String(num);
    }
  }

  const lower = text.toLowerCase();
  if (lower.includes("blender")) updates.use_case = "blender";
  else if (lower.includes("unity")) updates.use_case = "unity";
  else if (lower.includes("ai") || lower.includes("llm") || lower.includes("stable diffusion"))
    updates.use_case = "ai";
  else if (lower.includes("เล่นเกม") || lower.includes("gaming")) updates.use_case = "gaming";
  else if (lower.includes("ทำงาน") || lower.includes("เรียน") || lower.includes("office"))
    updates.use_case = "office";

  const brands = ["asus", "lenovo", "acer", "msi", "gigabyte", "intel", "amd", "nvidia", "rtx", "kingston", "wd"];
  for (const b of brands) {
    if (lower.includes(b)) {
      updates.preferred_brand = b.toUpperCase();
      break;
    }
  }

  for (const [key, value] of Object.entries(updates)) {
    await prisma.customerPreference.upsert({
      where: { customerId_key: { customerId, key } },
      update: { value, updatedAt: new Date() },
      create: { customerId, key, value },
    });
  }

  return updates;
}

export async function saveConversationSummary(
  conversationId: string,
  summary: string,
  keyTopics: string[],
  detectedBudget?: number,
  customerIntent?: string
): Promise<void> {
  const count = await prisma.message.count({ where: { conversationId } });
  await prisma.conversationSummary.create({
    data: {
      conversationId,
      summary,
      keyTopics,
      detectedBudget: detectedBudget ?? null,
      customerIntent: customerIntent ?? null,
      messageCount: count,
    },
  });
}
