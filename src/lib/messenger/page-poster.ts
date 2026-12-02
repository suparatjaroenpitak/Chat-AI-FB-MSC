import { prisma } from "../prisma";
import { getEnv } from "../env";
import { decryptSecret } from "../crypto";
import { generateAICompletion } from "../ai/provider";
import { resolveProductAffiliateLink } from "../affiliate/shopee";
import { logger } from "../logger";

export interface PagePublishResult {
  success: boolean;
  externalPostId?: string;
  permalinkUrl?: string;
  mode: "OFFICIAL_META_API" | "SIMULATOR_MOCK";
  error?: string;
}

const CONTENT_ANGLES = [
  {
    key: "PRODUCT_SPOTLIGHT",
    instruction: "เขียนโพสต์รีวิวเจาะลึกสินค้าเด่นประจำวัน บอกจุดเด่น 3 ข้อ เหมาะกับใคร และข้อจำกัดอย่างตรงไปตรงมา",
  },
  {
    key: "BUDGET_GUIDE",
    instruction: "เขียนโพสต์แนะนำความคุ้มค่าเทียบกับราคา บอกว่าทำไมรุ่นนี้ถึงน่าสนใจในงบนี้",
  },
  {
    key: "TECH_TIP",
    instruction: "ขึ้นต้นด้วยทิปส์ความรู้ไอทีสั้นๆ 2-3 บรรทัดที่เกี่ยวกับหมวดสินค้านี้ แล้วค่อยเชื่อมเข้าสู่การแนะนำสินค้าอย่างเป็นธรรมชาติ",
  },
  {
    key: "USE_CASE_BUILD",
    instruction: "เขียนโพสต์เน้นการใช้งานจริง เช่น เล่นเกม ทำงานเอกสาร แต่งภาพ ตัดต่อ หรือเรียนออนไลน์ ว่าสินค้านี้ตอบโจทย์ยังไง",
  },
  {
    key: "QUICK_QNA",
    instruction: "ขึ้นต้นด้วยคำถามที่ลูกค้ามักถามบ่อยเกี่ยวกับการเลือกซื้อสินค้ากลุ่มนี้ แล้วตอบสั้นๆ พร้อมแนะนำรุ่นนี้เป็นตัวเลือก",
  },
] as const;

export function resolvePostImageUrl(productId: string, rawImageUrl?: string | null): string {
  const base = getEnv().APP_URL.replace(/\/$/, "");
  if (rawImageUrl && !rawImageUrl.includes("placehold.co") && rawImageUrl.startsWith("http")) {
    return rawImageUrl;
  }
  // Automatically generate a crisp 1200x630 social card image when product has no real photo yet
  return `${base}/api/og/product/${encodeURIComponent(productId)}`;
}

/**
 * Generates an engaging Thai Facebook Page product post caption using the active AI model
 * (openai/gpt-oss-120b on Groq) with randomized content angles, grounded product data, and affiliate disclosure.
 */
export async function generateProductPostCaption(
  productId: string,
  angleOverride?: string
): Promise<{
  caption: string;
  imageUrl: string;
  linkUrl: string;
  angle: string;
}> {
  const product = await prisma.product.findUnique({ where: { id: productId } });
  if (!product) throw new Error("Product not found");

  const aff = await resolveProductAffiliateLink(product.id, "facebookpage", "website");
  const linkUrl = aff?.websiteUrl ?? `${getEnv().APP_URL}/products/${product.slug}`;
  const imageUrl = resolvePostImageUrl(product.id, product.imageUrl);
  const priceStr = Number(product.price).toLocaleString("th-TH");

  const pickedAngle =
    CONTENT_ANGLES.find((a) => a.key === angleOverride) ??
    CONTENT_ANGLES[Math.floor(Math.random() * CONTENT_ANGLES.length)]!;

  const fallbackCaption = [
    `🔥 แนะนำสินค้า IT คุ้มค่าวันนี้: ${product.name}`,
    `💰 ราคาอัปเดต: ฿${priceStr} (ราคาอาจเปลี่ยนแปลงตามช่วงเวลา)`,
    `✨ จุดเด่น: ${product.description}`,
    "",
    `👉 ดูสเปกและสั่งซื้อได้ที่: ${linkUrl}`,
    `💬 ทักแชทเพจสอบถามสเปกหรือให้ AI ช่วยจัดสเปกคอมตามงบได้เลยครับ!`,
    "",
    `หมายเหตุ: MSC Computer Store อาจได้รับค่าคอมมิชชันจากการแนะนำสินค้า (Affiliate)`,
    `#MSCComputerStore #${product.brand} #${product.category} #คอมพิวเตอร์`,
  ].join("\n");

  const aiRes = await generateAICompletion({
    agentKey: "computer_sales",
    messages: [
      {
        role: "system",
        content:
          "คุณคือนักเขียนคอนเทนต์ Facebook Page ของ MSC Computer Store เขียนโพสต์ภาษาไทยน่าอ่าน เป็นธรรมชาติ มีอีโมจิพอเหมาะ ห้ามแต่งสเปกหรือราคาเกินจากข้อมูลที่ให้ และต้องใส่ลิงก์สินค้าพร้อมข้อความเปิดเผย Affiliate เสมอ",
      },
      {
        role: "user",
        content: `สไตล์คอนเทนต์วันนี้: ${pickedAngle.instruction}\n\nข้อมูลสินค้าจริง:\nชื่อ: ${product.name}\nแบรนด์: ${product.brand}\nหมวด: ${product.category}\nราคา: ฿${priceStr}\nรายละเอียด: ${product.description}\nลิงก์สินค้า: ${linkUrl}`,
      },
    ],
    temperature: 0.7,
    maxTokens: 500,
  });

  const caption =
    aiRes && aiRes.content.trim().length > 20 ? aiRes.content.trim() : fallbackCaption;

  return {
    caption,
    imageUrl,
    linkUrl,
    angle: pickedAngle.key,
  };
}

/**
 * Picks a random active product that was NOT recently posted, generates AI caption + image,
 * and publishes directly to the Facebook Page.
 */
export async function autoPickAndPublishRandomPost(pageIdOverride?: string): Promise<{
  id: string;
  status: string;
  productName: string;
  angle: string;
  permalinkUrl?: string;
  error?: string;
}> {
  const env = getEnv();
  const pageId = pageIdOverride || env.META_PAGE_ID || "SIMULATOR_PAGE_001";

  const [recentPosts, allProducts] = await Promise.all([
    prisma.pagePost.findMany({
      orderBy: { createdAt: "desc" },
      take: 10,
      select: { productId: true },
    }),
    prisma.product.findMany({
      where: { isActive: true },
      select: { id: true, name: true },
    }),
  ]);

  if (allProducts.length === 0) {
    throw new Error("ไม่มีสินค้าในฐานข้อมูลสำหรับสุ่มโพสต์");
  }

  const recentIds = new Set(recentPosts.map((r) => r.productId).filter(Boolean));
  const freshPool = allProducts.filter((p) => !recentIds.has(p.id));
  const pool = freshPool.length > 0 ? freshPool : allProducts;
  const chosen = pool[Math.floor(Math.random() * pool.length)]!;

  const generated = await generateProductPostCaption(chosen.id);
  const pub = await publishToFacebookPage({
    pageId,
    caption: generated.caption,
    imageUrl: generated.imageUrl,
    linkUrl: generated.linkUrl,
  });

  const saved = await prisma.pagePost.create({
    data: {
      pageId,
      productId: chosen.id,
      caption: generated.caption,
      imageUrl: generated.imageUrl,
      linkUrl: generated.linkUrl,
      status: pub.success ? "PUBLISHED" : "FAILED",
      publishedAt: pub.success ? new Date() : null,
      externalPostId: pub.externalPostId ?? null,
      permalinkUrl: pub.permalinkUrl ?? null,
      errorMessage: pub.error ?? null,
    },
  });

  return {
    id: saved.id,
    status: saved.status,
    productName: chosen.name,
    angle: generated.angle,
    permalinkUrl: saved.permalinkUrl ?? undefined,
    error: pub.error,
  };
}

/**
 * Publishes a post to a Facebook Page using the Official Meta Graph API:
 * - POST /{page-id}/photos (when imageUrl is provided)
 * - POST /{page-id}/feed (text + link post)
 * Requires official `pages_manage_posts` permission on the Page Access Token.
 * NOTE: Meta deprecated the Groups API (`publish_to_groups`) in April 2024,
 * so group sharing must be done via the official Share Dialog in Admin UI.
 */
export async function publishToFacebookPage(params: {
  pageId?: string;
  caption: string;
  imageUrl?: string | null;
  linkUrl?: string | null;
}): Promise<PagePublishResult> {
  const env = getEnv();
  const targetPageId = params.pageId || env.META_PAGE_ID;
  const graphVersion = env.META_GRAPH_API_VERSION || "v21.0";

  let accessToken = env.META_PAGE_ACCESS_TOKEN;
  if (targetPageId) {
    const dbPage = await prisma.facebookPage.findUnique({ where: { pageId: targetPageId } });
    if (dbPage?.encryptedAccessToken) {
      try {
        accessToken = decryptSecret(dbPage.encryptedAccessToken) || accessToken;
      } catch {
        // Fallback to env token
      }
    }
  }

  if (!env.MESSENGER_ENABLED || !accessToken || !targetPageId) {
    const mockId = `sim_post_${Date.now()}`;
    return {
      success: true,
      externalPostId: mockId,
      permalinkUrl: `https://www.facebook.com/${targetPageId || "me"}`,
      mode: "SIMULATOR_MOCK",
    };
  }

  const usePhotoEndpoint =
    Boolean(params.imageUrl) && !params.imageUrl!.includes("placehold.co");
  const endpoint = usePhotoEndpoint
    ? `https://graph.facebook.com/${graphVersion}/${targetPageId}/photos`
    : `https://graph.facebook.com/${graphVersion}/${targetPageId}/feed`;

  const body: Record<string, string> = usePhotoEndpoint
    ? {
        url: params.imageUrl!,
        caption: params.caption,
        published: "true",
        access_token: accessToken,
      }
    : {
        message: params.caption,
        ...(params.linkUrl ? { link: params.linkUrl } : {}),
        published: "true",
        access_token: accessToken,
      };

  try {
    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });

    const data = (await res.json()) as {
      id?: string;
      post_id?: string;
      error?: { message?: string };
    };

    if (!res.ok) {
      const errMsg = data.error?.message ?? `Meta Graph API HTTP ${res.status}`;
      // If /photos fails (e.g. token permission scope), automatically fallback to /feed with OpenGraph link preview image
      if (usePhotoEndpoint) {
        logger.warn("page-poster", "Photo endpoint rejected, falling back to /feed with OG image link", {
          errMsg,
        });
        const feedRes = await fetch(
          `https://graph.facebook.com/${graphVersion}/${targetPageId}/feed`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              message: params.caption,
              ...(params.linkUrl ? { link: params.linkUrl } : {}),
              published: "true",
              access_token: accessToken,
            }),
          }
        );
        const feedData = (await feedRes.json()) as {
          id?: string;
          post_id?: string;
          error?: { message?: string };
        };
        if (feedRes.ok) {
          const postId = feedData.post_id || feedData.id || "";
          const parts = postId.split("_");
          const permalinkUrl =
            parts.length === 2
              ? `https://www.facebook.com/${parts[0]}/posts/${parts[1]}`
              : `https://www.facebook.com/${postId}`;
          return {
            success: true,
            externalPostId: postId,
            permalinkUrl,
            mode: "OFFICIAL_META_API",
          };
        }
      }
      logger.error("page-poster", "Failed to publish page post", { errMsg });
      return { success: false, mode: "OFFICIAL_META_API", error: errMsg };
    }

    const postId = data.post_id || data.id || "";
    const parts = postId.split("_");
    const permalinkUrl =
      parts.length === 2
        ? `https://www.facebook.com/${parts[0]}/posts/${parts[1]}`
        : `https://www.facebook.com/${postId}`;

    return {
      success: true,
      externalPostId: postId,
      permalinkUrl,
      mode: "OFFICIAL_META_API",
    };
  } catch (err) {
    return {
      success: false,
      mode: "OFFICIAL_META_API",
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * Executes due SCHEDULED posts, or automatically picks the next active product
 * to publish when triggered by Vercel Cron.
 */
export async function runAutoPagePostCron(): Promise<{
  publishedCount: number;
  results: Array<{ id: string; status: string; permalinkUrl?: string; error?: string }>;
}> {
  const env = getEnv();
  const now = new Date();
  const duePosts = await prisma.pagePost.findMany({
    where: {
      status: "SCHEDULED",
      scheduledAt: { lte: now },
    },
    orderBy: { scheduledAt: "asc" },
    take: 5,
  });

  const results: Array<{ id: string; status: string; permalinkUrl?: string; error?: string }> = [];

  for (const post of duePosts) {
    const pub = await publishToFacebookPage({
      pageId: post.pageId,
      caption: post.caption,
      imageUrl: post.imageUrl,
      linkUrl: post.linkUrl,
    });

    const status = pub.success ? "PUBLISHED" : "FAILED";
    await prisma.pagePost.update({
      where: { id: post.id },
      data: {
        status,
        publishedAt: pub.success ? new Date() : null,
        externalPostId: pub.externalPostId ?? null,
        permalinkUrl: pub.permalinkUrl ?? null,
        errorMessage: pub.error ?? null,
      },
    });
    results.push({ id: post.id, status, permalinkUrl: pub.permalinkUrl, error: pub.error });
  }

  // If no scheduled posts were queued and AUTO_PAGE_POST_ENABLED=true, auto-pick a random non-repeating product + AI caption + image
  if (duePosts.length === 0 && process.env.AUTO_PAGE_POST_ENABLED === "true") {
    const autoRes = await autoPickAndPublishRandomPost(env.META_PAGE_ID || "SIMULATOR_PAGE_001");
    results.push({
      id: autoRes.id,
      status: autoRes.status,
      permalinkUrl: autoRes.permalinkUrl,
      error: autoRes.error,
    });
  }

  return {
    publishedCount: results.filter((r) => r.status === "PUBLISHED").length,
    results,
  };
}
