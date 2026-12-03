import { prisma } from "../prisma";
import { getEnv } from "../env";
import { decryptSecret } from "../crypto";
import { generateAICompletion } from "../ai/provider";
import { resolveProductAffiliateLink } from "../affiliate/shopee";
import { validateSafeExternalUrl } from "../security/prompt-guard";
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
 * Searches Wikimedia Commons (free official API, no key required) for a real image URL
 * matching the English keyword suggested by Groq.
 */
async function searchWikimediaImageUrl(keyword: string): Promise<string | null> {
  try {
    const q = encodeURIComponent(keyword.slice(0, 80));
    const url = `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrsearch=${q}&gsrnamespace=6&gsrlimit=5&prop=imageinfo&iiprop=url|mime&iiurlwidth=1200&format=json&origin=*`;
    const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      query?: {
        pages?: Record<
          string,
          { imageinfo?: Array<{ thumburl?: string; url?: string; mime?: string }> }
        >;
      };
    };
    const pages = Object.values(data.query?.pages ?? {});
    for (const p of pages) {
      const info = p.imageinfo?.[0];
      if (info?.mime && (info.mime === "image/jpeg" || info.mime === "image/png")) {
        const candidate = info.thumburl || info.url;
        if (candidate && validateSafeExternalUrl(candidate)) return candidate;
      }
    }
  } catch {
    // Non-fatal
  }
  return null;
}

/**
 * Verifies that a candidate image URL is reachable and actually returns valid image bytes.
 */
async function verifyDownloadableImageUrl(url: string): Promise<boolean> {
  if (!validateSafeExternalUrl(url)) return false;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(12000) });
    if (!res.ok) return false;
    const ct = res.headers.get("content-type") || "";
    if (!ct.startsWith("image/")) return false;
    const buf = await res.arrayBuffer();
    return buf.byteLength > 5000;
  } catch {
    return false;
  }
}

/**
 * Generates a general AI & Technology news/insight article in Thai (NO links in caption)
 * and asks Groq to produce a matching image URL / visual prompt, then resolves and verifies
 * a real downloadable image URL for the app to fetch and attach to the Facebook Page post.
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
          "คุณคือนักเขียนบทความและคอลัมนิสต์ด้าน AI และเทคโนโลยี (สไตล์สื่อไอทีมืออาชีพ) เขียนเป็น 'บทความฉบับสมบูรณ์' ภาษาไทย ความยาว 450-700 คำ อ่านไหลลื่นเป็นธรรมชาติ ไม่ใช่แคปชันขายของสั้นๆ\n\nโครงสร้างบทความ:\n- ชื่อเรื่องบทความที่น่าสนใจ\n- บทนำ: เล่าบริบทและเหตุผลที่เรื่องนี้กำลังสำคัญในปัจจุบัน (1-2 ย่อหน้า)\n- เนื้อหาหลัก: แบ่งเป็น 3 หัวข้อย่อยชัดเจน อธิบายเชิงลึก ยกตัวอย่างจริง และเล่าให้คนทั่วไปเข้าใจได้ง่าย (เขียนเป็นย่อหน้าบรรยายสลับข้อย่อยเท่าที่จำเป็น)\n- มุมมองอนาคตและข้อคิดสำหรับผู้อ่าน (1 ย่อหน้า)\n- บทสรุป + คำถามชวนแลกเปลี่ยนความคิดเห็น + แฮชแท็ก #บทความAI #ข่าวAI #เทคโนโลยี #AIประเทศไทย\n\nกฎสำคัญ: ห้ามใส่ URL หรือลิงก์ใดๆ เด็ดขาด ห้ามใช้ Markdown ** หรือ # หน้าหัวข้อ ห้ามตอบเป็น JSON ใช้อีโมจิแต่น้อยให้ดูน่าเชื่อถือแบบบทความจริง\n\nรูปแบบการตอบ:\nIMAGE_PROMPT: <คำบรรยายภาพประกอบบทความภาษาอังกฤษ 1 บรรทัด สไตล์ภาพข่าวเทคโนโลยี ไม่มีตัวอักษรในภาพ>\nIMAGE_KEYWORD: <คำค้นหารูปภาพภาษาอังกฤษ 2-4 คำ>\nARTICLE:\n<บทความภาษาไทยฉบับเต็มพร้อมโพสต์>",
      },
      {
        role: "user",
        content: `หัวข้อบทความ: ${picked.headline}\nแนวทางเนื้อหา: ${picked.prompt}\nเขียนเป็นบทความเต็มรูปแบบ อ่านสนุก ได้สาระความรู้ลึกซึ้ง`,
      },
    ],
    temperature: 0.72,
    maxTokens: 3600,
  });

  let rawCaption = fallbackArticle;
  const groqImageUrl = "";
  let imagePrompt = `futuristic ${picked.tag.toLowerCase()} artificial intelligence glowing blue digital technology, photorealistic, clean composition, no text`;
  let imageKeyword = `artificial intelligence ${picked.tag.toLowerCase()}`;

  if (aiRes?.content) {
    const text = aiRes.content.trim();
    const promptMatch = text.match(/IMAGE_PROMPT:\s*(.+)/i);
    const kwMatch = text.match(/IMAGE_KEYWORD:\s*(.+)/i);
    const articleMatch = text.match(/ARTICLE:\s*([\s\S]+)/i);

    if (promptMatch?.[1]) imagePrompt = promptMatch[1].trim();
    if (kwMatch?.[1]) imageKeyword = kwMatch[1].trim();

    if (articleMatch?.[1] && articleMatch[1].trim().length > 40) {
      rawCaption = articleMatch[1].trim();
    } else if (!text.startsWith("{") && !text.includes('"caption"') && text.length > 40) {
      rawCaption = text
        .replace(/^IMAGE_PROMPT:.*$/gim, "")
        .replace(/^IMAGE_KEYWORD:.*$/gim, "")
        .trim();
    }
  }

  // Strip any accidental URLs, markdown bold **, or stray JSON artifacts
  const cleanCaption = rawCaption
    .replace(/https?:\/\/\S+/gi, "")
    .replace(/\\n/g, "\n")
    .replace(/\*\*/g, "")
    .trim();

  // Resolve real downloadable image URL in priority order:
  // 1. Direct URL suggested by Groq (verified downloadable image)
  // 2. Dynamic AI-generated image URL built from Groq's imagePrompt (Pollinations)
  // 3. Real photo URL found via Wikimedia Commons API using Groq's imageKeyword
  // 4. Built-in /api/og/article PNG poster fallback
  let resolvedImageUrl = "";

  if (groqImageUrl && (await verifyDownloadableImageUrl(groqImageUrl))) {
    resolvedImageUrl = groqImageUrl;
  }

  if (!resolvedImageUrl) {
    const pollinationsUrl = `https://image.pollinations.ai/prompt/${encodeURIComponent(
      imagePrompt.slice(0, 220)
    )}?width=1200&height=630&nologo=true&seed=${Date.now() % 100000}`;
    if (await verifyDownloadableImageUrl(pollinationsUrl)) {
      resolvedImageUrl = pollinationsUrl;
    }
  }

  if (!resolvedImageUrl) {
    const wikiUrl = await searchWikimediaImageUrl(imageKeyword);
    if (wikiUrl && (await verifyDownloadableImageUrl(wikiUrl))) {
      resolvedImageUrl = wikiUrl;
    }
  }

  if (!resolvedImageUrl) {
    resolvedImageUrl = buildArticlePosterUrl(
      picked.headline,
      picked.tag,
      "อัปเดตความรู้ AI และเทคโนโลยีประจำวัน"
    );
  }

  return {
    title: picked.headline,
    tag: picked.tag,
    caption: cleanCaption,
    imageUrl: resolvedImageUrl,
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
