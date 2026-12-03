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

const AI_TECH_TOPICS = [
  {
    tag: "AI AGENTS",
    headline: "AI Agent ยุคใหม่: จากแค่แชทบอท สู่ผู้ช่วยที่ทำงานแทนได้จริง",
    prompt: "เขียนบทความสั้นน่าอ่านเกี่ยวกับเทรนด์ AI Agent ที่ช่วยทำงานอัตโนมัติในธุรกิจและชีวิตประจำวัน",
  },
  {
    tag: "GENERATIVE AI",
    headline: "เทคนิคเขียน Prompt ให้ AI ตอบแม่นยำและใช้งานได้จริงในงานประจำวัน",
    prompt: "เขียนบทความแนะนำเทคนิคการใช้ AI / Prompting ให้ได้ผลลัพธ์คุณภาพสูงสำหรับคนทำงาน",
  },
  {
    tag: "LOCAL AI & HARDWARE",
    headline: "ทำไมเทรนด์รัน Local AI บนคอมพิวเตอร์ส่วนตัวถึงกำลังมาแรง",
    prompt: "เขียนบทความเกี่ยวกับการรันโมเดล AI บนเครื่องส่วนตัว (Local LLM / On-Device AI) ข้อดีเรื่องความเป็นส่วนตัวและสเปกที่เกี่ยวข้อง",
  },
  {
    tag: "CYBERSECURITY",
    headline: "รู้ทันภัยไซเบอร์ยุค AI: วิธีป้องกัน Deepfake และ Phishing เบื้องต้น",
    prompt: "เขียนบทความให้ความรู้ด้านความปลอดภัยไซเบอร์ในยุค AI วิธีสังเกต Deepfake และการป้องกันบัญชี",
  },
  {
    tag: "AI FOR WORK",
    headline: "5 วิธีใช้ AI ลดเวลางานเอกสารและสรุปข้อมูลให้เร็วขึ้นหลายเท่า",
    prompt: "เขียนบทความแชร์ 5 แนวทางใช้ AI เพิ่มประสิทธิภาพการทำงานประจำวันแบบทำตามได้ทันที",
  },
  {
    tag: "CLOUD & EDGE AI",
    headline: "Edge AI คืออะไร? ทำไมชิป NPU ในอุปกรณ์ยุคใหม่ถึงสำคัญ",
    prompt: "เขียนบทความอธิบาย Edge AI และชิป NPU แบบเข้าใจง่ายสำหรับคนทั่วไป",
  },
  {
    tag: "SOFTWARE DEV",
    headline: "AI Coding Assistant กำลังเปลี่ยนวิธีพัฒนาซอฟต์แวร์อย่างไร",
    prompt: "เขียนบทความเกี่ยวกับบทบาทของ AI ในการช่วยเขียนโค้ด ทดสอบระบบ และสิ่งที่นักพัฒนาต้องปรับตัว",
  },
  {
    tag: "TECH TREND",
    headline: "อนาคตของ Multimodal AI: เมื่อ AI เข้าใจทั้งข้อความ ภาพ เสียง และวิดีโอพร้อมกัน",
    prompt: "เขียนบทความอธิบาย Multimodal AI และตัวอย่างการประยุกต์ใช้จริงในยุคปัจจุบัน",
  },
  {
    tag: "AUTOMATION",
    headline: "Workflow Automation + AI: เปลี่ยนงานซ้ำซากให้รันอัตโนมัติ 24 ชั่วโมง",
    prompt: "เขียนบทความเกี่ยวกับการผสาน AI เข้ากับระบบ Workflow Automation เพื่อลดงานซ้ำซ้อน",
  },
  {
    tag: "DATA & PRIVACY",
    headline: "ใช้ AI อย่างปลอดภัย: ข้อมูลแบบไหนที่ไม่ควรส่งให้ AI สาธารณะ",
    prompt: "เขียนบทความเตือนสติและแนะนำแนวทางป้องกันข้อมูลรั่วไหลเมื่อใช้งาน AI ในองค์กร",
  },
] as const;

export function buildArticlePosterUrl(title: string, tag: string, subtitle: string): string {
  const base = getEnv().APP_URL.replace(/\/$/, "");
  const q = new URLSearchParams({
    title: title.slice(0, 100),
    tag: tag.slice(0, 30),
    subtitle: subtitle.slice(0, 120),
  });
  return `${base}/api/og/article?${q.toString()}`;
}

/**
 * Generates a general AI & Technology news/insight article in Thai (NO affiliate links)
 * along with a matching generated 1200x630 poster image URL.
 */
export async function generateAiTechNewsArticle(): Promise<{
  title: string;
  tag: string;
  caption: string;
  imageUrl: string;
}> {
  // Avoid repeating recently posted headlines
  const recentPosts = await prisma.pagePost.findMany({
    orderBy: { createdAt: "desc" },
    take: 6,
    select: { caption: true },
  });
  const recentText = recentPosts.map((p) => p.caption).join("\n");
  const freshTopics = AI_TECH_TOPICS.filter((t) => !recentText.includes(t.headline));
  const pool = freshTopics.length > 0 ? freshTopics : [...AI_TECH_TOPICS];
  const picked = pool[Math.floor(Math.random() * pool.length)]!;

  const fallbackArticle = [
    `🤖 ${picked.headline}`,
    "",
    `ในยุคที่เทคโนโลยี AI พัฒนาอย่างรวดเร็ว การเข้าใจเครื่องมือและแนวคิดใหม่ๆ ช่วยให้เราทำงานได้ฉลาดขึ้น ประหยัดเวลา และเตรียมพร้อมรับการเปลี่ยนแปลงในอนาคต`,
    "",
    `📌 ประเด็นสำคัญที่น่าติดตาม:`,
    `• AI ไม่ได้เข้ามาแทนที่คนทั้งหมด แต่คนที่ใช้ AI เป็นจะทำงานได้เร็วและแม่นยำกว่า`,
    `• การเลือกใช้เทคโนโลยีให้เหมาะกับงานและคำนึงถึงความปลอดภัยข้อมูลคือหัวใจสำคัญ`,
    `• ติดตามอัปเดตข่าวสาร AI และเทคโนโลยีได้ทุกวันที่เพจนี้ (06:00 / 12:00 / 18:00 น.)`,
    "",
    `เพื่อนๆ คิดเห็นอย่างไรกับเทรนด์นี้ คอมเมนต์แลกเปลี่ยนกันได้เลยครับ 👇`,
    "",
    `#ข่าวAI #เทคโนโลยี #AIประเทศไทย #นวัตกรรม #TechNews`,
  ].join("\n");

  const aiRes = await generateAICompletion({
    agentKey: "customer_service",
    messages: [
      {
        role: "system",
        content:
          "คุณคือบรรณาธิการข่าว AI และเทคโนโลยีบน Facebook Page เขียนบทความภาษาไทยให้อ่านง่าย น่าสนใจ เป็นกันเอง ความยาวพอดี (120-200 คำ) แบ่งย่อหน้าชัดเจน ใช้ Bullet และอีโมจิพอเหมาะ ห้ามใส่ลิงก์เว็บหรือลิงก์ขายสินค้าเด็ดขาด ปิดท้ายด้วยคำถามชวนคอมเมนต์และแฮชแท็ก #ข่าวAI #เทคโนโลยี #TechNews",
      },
      {
        role: "user",
        content: `หัวข้อ: ${picked.headline}\nคำแนะนำ: ${picked.prompt}\nเงื่อนไขสำคัญ: ห้ามใส่ URL หรือลิงก์ใดๆ ในบทความ`,
      },
    ],
    temperature: 0.75,
    maxTokens: 600,
  });

  // Strip any accidental URLs if LLM generated one
  const rawCaption =
    aiRes && aiRes.content.trim().length > 40 ? aiRes.content.trim() : fallbackArticle;
  const cleanCaption = rawCaption.replace(/https?:\/\/\S+/gi, "").trim();

  const imageUrl = buildArticlePosterUrl(
    picked.headline,
    picked.tag,
    "อัปเดตความรู้ AI และเทคโนโลยีประจำวัน"
  );

  return {
    title: picked.headline,
    tag: picked.tag,
    caption: cleanCaption,
    imageUrl,
  };
}

/**
 * Generates a product post caption (kept for optional manual product posts in Admin UI).
 */
export async function generateProductPostCaption(productId: string): Promise<{
  caption: string;
  imageUrl: string;
  linkUrl: string;
  angle: string;
}> {
  const product = await prisma.product.findUnique({ where: { id: productId } });
  if (!product) throw new Error("Product not found");

  const aff = await resolveProductAffiliateLink(product.id, "facebookpage", "website");
  const linkUrl = aff?.websiteUrl ?? `${getEnv().APP_URL}/products/${product.slug}`;
  const priceStr = Number(product.price).toLocaleString("th-TH");
  const base = getEnv().APP_URL.replace(/\/$/, "");
  const imageUrl =
    product.imageUrl && !product.imageUrl.includes("placehold.co")
      ? product.imageUrl
      : `${base}/api/og/product/${encodeURIComponent(product.id)}`;

  const caption = [
    `🔥 ${product.name}`,
    `💰 ราคาอัปเดต: ฿${priceStr}`,
    `✨ ${product.description}`,
    `👉 ${linkUrl}`,
  ].join("\n");

  return { caption, imageUrl, linkUrl, angle: "PRODUCT" };
}

/**
 * Publishes a post to a Facebook Page using Official Meta Graph API v21.0:
 * 1. If imageUrl is provided, downloads the PNG/JPEG and uploads via multipart/form-data (`source`)
 *    to `POST /{pageId}/photos` (most reliable official method — Facebook doesn't need to crawl our URL).
 * 2. If `/photos` fails due to token permissions, falls back to `POST /{pageId}/feed` (text post).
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

  const formatPermalink = (postId: string) => {
    const parts = postId.split("_");
    return parts.length === 2
      ? `https://www.facebook.com/${parts[0]}/posts/${parts[1]}`
      : `https://www.facebook.com/${postId}`;
  };

  // 1. Try Official Photo Upload (`POST /{pageId}/photos`) when imageUrl is available
  if (params.imageUrl && !params.imageUrl.includes("placehold.co")) {
    try {
      const imgRes = await fetch(params.imageUrl);
      if (imgRes.ok) {
        const arrayBuf = await imgRes.arrayBuffer();
        const contentType = imgRes.headers.get("content-type") || "image/png";
        const form = new FormData();
        form.append("source", new Blob([arrayBuf], { type: contentType }), "post-image.png");
        form.append("message", params.caption);
        form.append("published", "true");
        form.append("access_token", accessToken);

        const photoRes = await fetch(
          `https://graph.facebook.com/${graphVersion}/${targetPageId}/photos`,
          { method: "POST", body: form }
        );
        const photoData = (await photoRes.json()) as {
          id?: string;
          post_id?: string;
          error?: { message?: string };
        };

        if (photoRes.ok) {
          const postId = photoData.post_id || photoData.id || "";
          return {
            success: true,
            externalPostId: postId,
            permalinkUrl: formatPermalink(postId),
            mode: "OFFICIAL_META_API",
          };
        }

        logger.warn("page-poster", "Photo upload rejected by Meta, falling back to /feed", {
          error: photoData.error?.message,
        });
      }
    } catch (err) {
      logger.warn("page-poster", "Photo fetch/upload failed, falling back to /feed", {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  // 2. Publish to `POST /{pageId}/feed` (no link unless explicitly passed)
  try {
    const feedForm = new URLSearchParams();
    feedForm.set("message", params.caption);
    if (params.linkUrl) feedForm.set("link", params.linkUrl);
    feedForm.set("published", "true");
    feedForm.set("access_token", accessToken);

    const feedRes = await fetch(
      `https://graph.facebook.com/${graphVersion}/${targetPageId}/feed`,
      {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: feedForm.toString(),
      }
    );
    const feedData = (await feedRes.json()) as {
      id?: string;
      post_id?: string;
      error?: { message?: string };
    };

    if (!feedRes.ok) {
      const errMsg = feedData.error?.message ?? `Meta Graph API HTTP ${feedRes.status}`;
      return { success: false, mode: "OFFICIAL_META_API", error: errMsg };
    }

    const postId = feedData.post_id || feedData.id || "";
    return {
      success: true,
      externalPostId: postId,
      permalinkUrl: formatPermalink(postId),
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
 * Publishes an autonomous AI & Tech News article (with generated poster image and NO links).
 */
export async function autoPickAndPublishRandomPost(pageIdOverride?: string): Promise<{
  id: string;
  status: string;
  productName: string;
  angle: string;
  imageUrl: string;
  permalinkUrl?: string;
  error?: string;
}> {
  const env = getEnv();
  const pageId = pageIdOverride || env.META_PAGE_ID || "SIMULATOR_PAGE_001";

  const article = await generateAiTechNewsArticle();
  const pub = await publishToFacebookPage({
    pageId,
    caption: article.caption,
    imageUrl: article.imageUrl,
    linkUrl: null, // Explicitly NO link
  });

  const saved = await prisma.pagePost.create({
    data: {
      pageId,
      productId: null,
      caption: article.caption,
      imageUrl: article.imageUrl,
      linkUrl: null,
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
    productName: article.title,
    angle: article.tag,
    imageUrl: article.imageUrl,
    permalinkUrl: saved.permalinkUrl ?? undefined,
    error: pub.error,
  };
}

/**
 * Executes due SCHEDULED posts, or automatically publishes a fresh AI & Tech News
 * article with generated image when triggered by the 06:00 / 12:00 / 18:00 schedule.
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

  // Publish autonomous AI & Tech News article unless explicitly disabled (AUTO_PAGE_POST_ENABLED=false)
  if (duePosts.length === 0 && process.env.AUTO_PAGE_POST_ENABLED !== "false") {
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
