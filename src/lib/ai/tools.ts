import { z } from "zod";
import { ProductCategory, Prisma } from "@prisma/client";
import { prisma } from "../prisma";
import { checkRateLimit } from "../rate-limit";
import { resolveProductAffiliateLink } from "../affiliate/shopee";
import { checkPcCompatibility, generatePcBuild } from "../pc-builder/compatibility";
import { searchKnowledgeBase as ragSearch } from "./rag";
import { AGENT_PROMPTS } from "./system-prompt";
import { ToolDefinition } from "./provider";
import { publishRealtimeEvent } from "../realtime";

export interface ToolExecutionContext {
  agentKey: string;
  pageId: string;
  customerId: string;
  conversationId: string;
}

export interface ToolExecutionResult {
  success: boolean;
  data?: unknown;
  error?: string;
}

// ============================================================================
// ZOD SCHEMAS FOR ALL 15 TOOLS
// ============================================================================

export const toolSchemas = {
  searchProducts: z.object({
    query: z.string().min(1).max(120),
    category: z.nativeEnum(ProductCategory).optional(),
    brand: z.string().max(60).optional(),
    maxPrice: z.number().positive().optional(),
    limit: z.number().int().min(1).max(10).default(5),
  }),
  getProductDetails: z.object({
    productId: z.string().min(1),
  }),
  getProductPrice: z.object({
    productId: z.string().min(1),
  }),
  getPriceHistory: z.object({
    productId: z.string().min(1),
    limit: z.number().int().min(1).max(20).default(10),
  }),
  compareProducts: z.object({
    productIds: z.array(z.string().min(1)).min(2).max(4),
  }),
  recommendProducts: z.object({
    useCase: z.string().min(1).max(120),
    category: z.nativeEnum(ProductCategory).optional(),
    maxBudget: z.number().positive().optional(),
    limit: z.number().int().min(1).max(5).default(4),
  }),
  findProductsByBudget: z.object({
    maxBudget: z.number().positive(),
    minBudget: z.number().nonnegative().optional(),
    category: z.nativeEnum(ProductCategory).optional(),
    limit: z.number().int().min(1).max(5).default(5),
  }),
  buildComputer: z.object({
    budget: z.number().min(10000).max(500000),
    useCase: z.string().default("gaming"),
    includeMonitor: z.boolean().default(false),
  }),
  checkCompatibility: z.object({
    productIds: z.array(z.string().min(1)).min(2).max(10),
  }),
  getAffiliateLink: z.object({
    productId: z.string().min(1),
    subId: z.string().max(40).optional(),
  }),
  generateAffiliateLink: z.object({
    productId: z.string().min(1),
    subId: z.string().max(40).default("messenger"),
  }),
  getPromotion: z.object({
    code: z.string().max(40).optional(),
  }),
  searchKnowledgeBase: z.object({
    query: z.string().min(1).max(200),
    limit: z.number().int().min(1).max(6).default(4),
  }),
  getConversationHistory: z.object({
    limit: z.number().int().min(1).max(15).default(8),
  }),
  requestHumanAgent: z.object({
    reason: z.string().min(2).max(300),
    priority: z.enum(["NORMAL", "HIGH", "URGENT"]).default("NORMAL"),
  }),
} as const;

export type ToolName = keyof typeof toolSchemas;

// ============================================================================
// JSON SCHEMA DEFINITIONS FOR LLM FUNCTION CALLING
// ============================================================================

export const ALL_TOOL_DEFINITIONS: Record<ToolName, ToolDefinition> = {
  searchProducts: {
    name: "searchProducts",
    description: "ค้นหาสินค้าคอมพิวเตอร์และอุปกรณ์ IT จากฐานข้อมูลจริงของ MSC Computer Store",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "คำค้นหา เช่น โน้ตบุ๊ก, RTX 4060, RAM DDR5" },
        category: { type: "string", enum: Object.values(ProductCategory) },
        brand: { type: "string" },
        maxPrice: { type: "number" },
        limit: { type: "number" },
      },
      required: ["query"],
    },
  },
  getProductDetails: {
    name: "getProductDetails",
    description: "ดึงรายละเอียดสินค้า สเปก ราคา และคะแนนรีวิวจาก productId",
    parameters: {
      type: "object",
      properties: { productId: { type: "string" } },
      required: ["productId"],
    },
  },
  getProductPrice: {
    name: "getProductPrice",
    description: "ตรวจสอบราคาล่าสุดและเวลาอัปเดตราคาของสินค้า",
    parameters: {
      type: "object",
      properties: { productId: { type: "string" } },
      required: ["productId"],
    },
  },
  getPriceHistory: {
    name: "getPriceHistory",
    description: "ดูประวัติราคาของสินค้าย้อนหลัง",
    parameters: {
      type: "object",
      properties: { productId: { type: "string" }, limit: { type: "number" } },
      required: ["productId"],
    },
  },
  compareProducts: {
    name: "compareProducts",
    description: "เปรียบเทียบสเปกและราคาสินค้า 2-4 รายการ",
    parameters: {
      type: "object",
      properties: { productIds: { type: "array", items: { type: "string" } } },
      required: ["productIds"],
    },
  },
  recommendProducts: {
    name: "recommendProducts",
    description: "แนะนำสินค้า 3-5 รายการที่เหมาะกับลักษณะงานและงบประมาณ",
    parameters: {
      type: "object",
      properties: {
        useCase: { type: "string", description: "ลักษณะงาน เช่น gaming, blender, unity, ai, office" },
        category: { type: "string", enum: Object.values(ProductCategory) },
        maxBudget: { type: "number" },
        limit: { type: "number" },
      },
      required: ["useCase"],
    },
  },
  findProductsByBudget: {
    name: "findProductsByBudget",
    description: "ค้นหาสินค้าตามช่วงงบประมาณ",
    parameters: {
      type: "object",
      properties: {
        maxBudget: { type: "number" },
        minBudget: { type: "number" },
        category: { type: "string", enum: Object.values(ProductCategory) },
        limit: { type: "number" },
      },
      required: ["maxBudget"],
    },
  },
  buildComputer: {
    name: "buildComputer",
    description: "จัดสเปกคอมพิวเตอร์ครบชุด ตรวจสอบความเข้ากันได้ และสร้างลิงก์รายการสเปก",
    parameters: {
      type: "object",
      properties: {
        budget: { type: "number" },
        useCase: { type: "string" },
        includeMonitor: { type: "boolean" },
      },
      required: ["budget"],
    },
  },
  checkCompatibility: {
    name: "checkCompatibility",
    description: "ตรวจสอบความเข้ากันได้ของอุปกรณ์คอมพิวเตอร์ (Socket, RAM, PSU, Case, Storage)",
    parameters: {
      type: "object",
      properties: { productIds: { type: "array", items: { type: "string" } } },
      required: ["productIds"],
    },
  },
  getAffiliateLink: {
    name: "getAffiliateLink",
    description: "ดึงลิงก์ซื้อสินค้าที่ได้รับอนุญาต (Shopee Affiliate หรือลิงก์เว็บไซต์ MSC Computer Store)",
    parameters: {
      type: "object",
      properties: { productId: { type: "string" }, subId: { type: "string" } },
      required: ["productId"],
    },
  },
  generateAffiliateLink: {
    name: "generateAffiliateLink",
    description: "สร้างลิงก์ Affiliate จาก Official API พร้อม Sub ID ที่ปลอดภัย (ไม่มีข้อมูลส่วนตัวลูกค้า)",
    parameters: {
      type: "object",
      properties: { productId: { type: "string" }, subId: { type: "string" } },
      required: ["productId"],
    },
  },
  getPromotion: {
    name: "getPromotion",
    description: "ตรวจสอบโปรโมชั่นและโค้ดส่วนลดที่ใช้งานได้ในปัจจุบัน",
    parameters: {
      type: "object",
      properties: { code: { type: "string" } },
    },
  },
  searchKnowledgeBase: {
    name: "searchKnowledgeBase",
    description: "ค้นหาความรู้ คู่มือซ่อมคอม FAQ และนโยบายร้านค้าผ่าน RAG",
    parameters: {
      type: "object",
      properties: { query: { type: "string" }, limit: { type: "number" } },
      required: ["query"],
    },
  },
  getConversationHistory: {
    name: "getConversationHistory",
    description: "ดึงประวัติแชทล่าสุดของลูกค้ารายนี้เท่านั้น",
    parameters: {
      type: "object",
      properties: { limit: { type: "number" } },
    },
  },
  requestHumanAgent: {
    name: "requestHumanAgent",
    description: "ส่งต่อการสนทนาให้เจ้าหน้าที่ดูแลเมื่อไม่สามารถตอบได้หรือเป็นปัญหาที่ต้องตรวจเครื่องจริง",
    parameters: {
      type: "object",
      properties: {
        reason: { type: "string" },
        priority: { type: "string", enum: ["NORMAL", "HIGH", "URGENT"] },
      },
      required: ["reason"],
    },
  },
};

export function getAllowedToolsForAgent(agentKey: string): ToolDefinition[] {
  const allowed = AGENT_PROMPTS[agentKey]?.allowedTools ?? [];
  return allowed
    .filter((name): name is ToolName => name in ALL_TOOL_DEFINITIONS)
    .map((name) => ALL_TOOL_DEFINITIONS[name]);
}

export function isToolAllowedForAgent(agentKey: string, toolName: string): boolean {
  const allowed = AGENT_PROMPTS[agentKey]?.allowedTools ?? [];
  return allowed.includes(toolName);
}

/**
 * Executes a validated, permission-checked, rate-limited AI Tool.
 * Guarantees no raw SQL execution and strict per-customer isolation.
 */
export async function executeAgentTool(
  toolName: string,
  rawArgs: unknown,
  ctx: ToolExecutionContext
): Promise<ToolExecutionResult> {
  // 1. Permission Check
  if (!isToolAllowedForAgent(ctx.agentKey, toolName)) {
    return {
      success: false,
      error: `Permission denied: Agent '${ctx.agentKey}' is not allowed to call tool '${toolName}'`,
    };
  }

  if (!(toolName in toolSchemas)) {
    return { success: false, error: `Unknown tool: ${toolName}` };
  }

  // 2. Per-conversation Tool Rate Limit
  const rl = await checkRateLimit(`tool:${ctx.conversationId}:${toolName}`, 15, 60_000);
  if (!rl.allowed) {
    return { success: false, error: "Tool rate limit exceeded. Please try again shortly." };
  }

  // 3. Zod Validation
  const schema = toolSchemas[toolName as ToolName];
  const parsed = schema.safeParse(rawArgs ?? {});
  if (!parsed.success) {
    return {
      success: false,
      error: `Invalid tool arguments: ${parsed.error.issues.map((i) => i.message).join(", ")}`,
    };
  }

  try {
    switch (toolName as ToolName) {
      case "searchProducts": {
        const args = parsed.data as z.infer<typeof toolSchemas.searchProducts>;
        const where: Prisma.ProductWhereInput = {
          isActive: true,
          ...(args.category ? { category: args.category } : {}),
          ...(args.brand ? { brand: { contains: args.brand, mode: "insensitive" } } : {}),
          ...(args.maxPrice ? { price: { lte: args.maxPrice } } : {}),
          OR: [
            { name: { contains: args.query, mode: "insensitive" } },
            { brand: { contains: args.query, mode: "insensitive" } },
            { description: { contains: args.query, mode: "insensitive" } },
          ],
        };
        const products = await prisma.product.findMany({
          where,
          orderBy: [{ rating: "desc" }, { price: "asc" }],
          take: args.limit,
        });
        return {
          success: true,
          data: products.map((p) => ({
            id: p.id,
            sku: p.sku,
            name: p.name,
            brand: p.brand,
            category: p.category,
            price: Number(p.price),
            rating: p.rating,
            shopName: p.shopName,
            imageUrl: p.imageUrl,
            specs: p.specs,
            priceUpdatedAt: p.priceUpdatedAt.toISOString(),
          })),
        };
      }

      case "getProductDetails": {
        const args = parsed.data as z.infer<typeof toolSchemas.getProductDetails>;
        const p = await prisma.product.findUnique({ where: { id: args.productId } });
        if (!p) return { success: false, error: "ไม่พบสินค้าที่ระบุในระบบ" };
        const aff = await resolveProductAffiliateLink(p.id, "messenger", "messenger");
        return {
          success: true,
          data: {
            id: p.id,
            name: p.name,
            brand: p.brand,
            category: p.category,
            price: Number(p.price),
            description: p.description,
            specs: p.specs,
            rating: p.rating,
            shopName: p.shopName,
            imageUrl: p.imageUrl,
            priceUpdatedAt: p.priceUpdatedAt.toISOString(),
            purchaseUrl: aff?.url,
            websiteUrl: aff?.websiteUrl,
          },
        };
      }

      case "getProductPrice": {
        const args = parsed.data as z.infer<typeof toolSchemas.getProductPrice>;
        const p = await prisma.product.findUnique({
          where: { id: args.productId },
          select: { id: true, name: true, price: true, originalPrice: true, priceUpdatedAt: true },
        });
        if (!p) return { success: false, error: "ไม่พบสินค้าในระบบ" };
        return {
          success: true,
          data: {
            id: p.id,
            name: p.name,
            price: Number(p.price),
            originalPrice: p.originalPrice ? Number(p.originalPrice) : null,
            priceUpdatedAt: p.priceUpdatedAt.toISOString(),
            note: "ราคาอาจมีการเปลี่ยนแปลงตามช่วงเวลา",
          },
        };
      }

      case "getPriceHistory": {
        const args = parsed.data as z.infer<typeof toolSchemas.getPriceHistory>;
        const rows = await prisma.priceHistory.findMany({
          where: { productId: args.productId },
          orderBy: { recordedAt: "desc" },
          take: args.limit,
        });
        return {
          success: true,
          data: rows.map((r) => ({
            price: Number(r.price),
            source: r.source,
            recordedAt: r.recordedAt.toISOString(),
          })),
        };
      }

      case "compareProducts": {
        const args = parsed.data as z.infer<typeof toolSchemas.compareProducts>;
        const products = await prisma.product.findMany({
          where: { id: { in: args.productIds } },
        });
        return {
          success: true,
          data: products.map((p) => ({
            id: p.id,
            name: p.name,
            brand: p.brand,
            price: Number(p.price),
            rating: p.rating,
            specs: p.specs,
          })),
        };
      }

      case "recommendProducts": {
        const args = parsed.data as z.infer<typeof toolSchemas.recommendProducts>;
        const all = await prisma.product.findMany({
          where: {
            isActive: true,
            ...(args.category ? { category: args.category } : {}),
            ...(args.maxBudget ? { price: { lte: args.maxBudget } } : {}),
          },
          orderBy: [{ rating: "desc" }, { price: "asc" }],
          take: 25,
        });
        const uc = args.useCase.toLowerCase();
        const ranked = all
          .map((p) => {
            const specStr = JSON.stringify(p.specs).toLowerCase();
            const textStr = `${p.name} ${p.description}`.toLowerCase();
            let score = p.rating ?? 4.0;
            if (specStr.includes(uc) || textStr.includes(uc)) score += 3;
            return { p, score };
          })
          .sort((a, b) => b.score - a.score)
          .slice(0, args.limit);

        const results = await Promise.all(
          ranked.map(async ({ p }) => {
            const aff = await resolveProductAffiliateLink(
              p.id,
              p.category === "LAPTOP" ? "laptop" : p.category === "GPU" ? "gpu" : "messenger",
              "messenger"
            );
            return {
              id: p.id,
              name: p.name,
              brand: p.brand,
              category: p.category,
              price: Number(p.price),
              rating: p.rating,
              shopName: p.shopName,
              imageUrl: p.imageUrl,
              specs: p.specs,
              priceUpdatedAt: p.priceUpdatedAt.toISOString(),
              affiliateUrl: aff?.url,
              websiteUrl: aff?.websiteUrl,
            };
          })
        );
        return { success: true, data: results };
      }

      case "findProductsByBudget": {
        const args = parsed.data as z.infer<typeof toolSchemas.findProductsByBudget>;
        const products = await prisma.product.findMany({
          where: {
            isActive: true,
            ...(args.category ? { category: args.category } : {}),
            price: {
              lte: args.maxBudget,
              ...(args.minBudget !== undefined ? { gte: args.minBudget } : {}),
            },
          },
          orderBy: [{ price: "desc" }, { rating: "desc" }],
          take: args.limit,
        });
        const results = await Promise.all(
          products.map(async (p) => {
            const aff = await resolveProductAffiliateLink(p.id, "messenger", "messenger");
            return {
              id: p.id,
              name: p.name,
              brand: p.brand,
              category: p.category,
              price: Number(p.price),
              rating: p.rating,
              imageUrl: p.imageUrl,
              specs: p.specs,
              priceUpdatedAt: p.priceUpdatedAt.toISOString(),
              affiliateUrl: aff?.url,
              websiteUrl: aff?.websiteUrl,
            };
          })
        );
        return { success: true, data: results };
      }

      case "buildComputer": {
        const args = parsed.data as z.infer<typeof toolSchemas.buildComputer>;
        const build = await generatePcBuild({
          budget: args.budget,
          useCase: args.useCase,
          includeMonitor: args.includeMonitor,
          conversationId: ctx.conversationId,
        });
        return { success: true, data: build };
      }

      case "checkCompatibility": {
        const args = parsed.data as z.infer<typeof toolSchemas.checkCompatibility>;
        const products = await prisma.product.findMany({
          where: { id: { in: args.productIds } },
        });
        const map: Partial<Record<ProductCategory, (typeof products)[number]>> = {};
        for (const p of products) {
          map[p.category] = p;
        }
        return { success: true, data: checkPcCompatibility(map) };
      }

      case "getAffiliateLink":
      case "generateAffiliateLink": {
        const args = parsed.data as { productId: string; subId?: string };
        const link = await resolveProductAffiliateLink(args.productId, args.subId, "messenger");
        if (!link) return { success: false, error: "ไม่พบสินค้าเพื่อสร้างลิงก์" };
        return { success: true, data: link };
      }

      case "getPromotion": {
        const args = parsed.data as z.infer<typeof toolSchemas.getPromotion>;
        const now = new Date();
        const promos = await prisma.promotion.findMany({
          where: {
            isActive: true,
            validFrom: { lte: now },
            validUntil: { gte: now },
            ...(args.code ? { code: { equals: args.code, mode: "insensitive" } } : {}),
          },
        });
        return {
          success: true,
          data: promos.map((pr) => ({
            code: pr.code,
            title: pr.title,
            description: pr.description,
            minSpend: pr.minSpend ? Number(pr.minSpend) : null,
            validUntil: pr.validUntil.toISOString(),
          })),
        };
      }

      case "searchKnowledgeBase": {
        const args = parsed.data as z.infer<typeof toolSchemas.searchKnowledgeBase>;
        const hits = await ragSearch(args.query, args.limit);
        return { success: true, data: hits };
      }

      case "getConversationHistory": {
        const args = parsed.data as z.infer<typeof toolSchemas.getConversationHistory>;
        // Strictly isolated to current conversation + pageId + customerId
        const msgs = await prisma.message.findMany({
          where: {
            conversationId: ctx.conversationId,
            conversation: { pageId: ctx.pageId, customerId: ctx.customerId },
          },
          orderBy: { createdAt: "desc" },
          take: args.limit,
        });
        return {
          success: true,
          data: msgs.reverse().map((m) => ({
            senderType: m.senderType,
            text: m.text,
            createdAt: m.createdAt.toISOString(),
          })),
        };
      }

      case "requestHumanAgent": {
        const args = parsed.data as z.infer<typeof toolSchemas.requestHumanAgent>;
        await prisma.conversation.update({
          where: { id: ctx.conversationId },
          data: { status: "HUMAN_REQUESTED" },
        });
        await prisma.notification.create({
          data: {
            type: "HANDOFF_REQUESTED",
            title: `ลูกค้าขอติดต่อเจ้าหน้าที่ (${args.priority})`,
            body: args.reason,
            linkUrl: `/admin?tab=inbox&conversationId=${ctx.conversationId}`,
          },
        });
        publishRealtimeEvent({
          type: "HANDOFF_REQUESTED",
          pageId: ctx.pageId,
          conversationId: ctx.conversationId,
          payload: { reason: args.reason, priority: args.priority },
        });
        return {
          success: true,
          data: {
            status: "HUMAN_REQUESTED",
            message: "ส่งต่อเรื่องให้เจ้าหน้าที่ MSC Computer Store เรียบร้อยแล้ว",
          },
        };
      }
    }
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
