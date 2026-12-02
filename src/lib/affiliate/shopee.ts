import crypto from "crypto";
import { ProductCategory } from "@prisma/client";
import { getEnv } from "../env";
import { prisma } from "../prisma";
import { logger } from "../logger";
import { generateLazadaTrackingLink } from "./lazada";

export type AllowedSubId = "messenger" | "facebookpage" | "laptop" | "gpu" | "pcbuilder" | "general";

const ALLOWED_SUB_IDS = new Set<string>([
  "messenger",
  "facebookpage",
  "laptop",
  "gpu",
  "pcbuilder",
  "general",
]);

export interface AffiliateLinkResult {
  productId: string;
  productName: string;
  url: string;
  websiteUrl: string;
  isDirectShopeeAffiliate: boolean;
  subId: string;
  disclosureText: string;
  note?: string;
}

/**
 * Sanitizes subId to strictly allow predefined campaign/source tags.
 * NEVER allows PSID, customer names, phone numbers, or any PII in affiliate URLs.
 */
export function sanitizeAffiliateSubId(rawSubId?: string): AllowedSubId {
  const normalized = (rawSubId ?? "messenger").toLowerCase().replace(/[^a-z0-9_-]/g, "");
  if (ALLOWED_SUB_IDS.has(normalized)) {
    return normalized as AllowedSubId;
  }
  return "messenger";
}

export function buildWebsiteProductUrl(slug: string, subId: AllowedSubId): string {
  const { APP_URL } = getEnv();
  const base = APP_URL.replace(/\/$/, "");
  return `${base}/products/${encodeURIComponent(slug)}?utm_source=${subId}&utm_medium=ai_assistant`;
}

/**
 * Calls Official Shopee Affiliate Open Platform GraphQL API (generateShortLink)
 * when SHOPEE_AFFILIATE_ENABLED=true and credentials are configured.
 */
async function callOfficialShopeeShortLinkApi(
  originUrl: string,
  subIds: string[]
): Promise<string | null> {
  const env = getEnv();
  if (!env.SHOPEE_AFFILIATE_ENABLED || !env.SHOPEE_AFFILIATE_APP_ID || !env.SHOPEE_AFFILIATE_SECRET) {
    return null;
  }

  const timestamp = Math.floor(Date.now() / 1000);
  const query = `mutation { generateShortLink(input: { originUrl: ${JSON.stringify(
    originUrl
  )}, subIds: ${JSON.stringify(subIds)} }) { shortLink } }`;
  const payload = JSON.stringify({ query });

  const signature = crypto
    .createHash("sha256")
    .update(`${env.SHOPEE_AFFILIATE_APP_ID}${timestamp}${payload}${env.SHOPEE_AFFILIATE_SECRET}`)
    .digest("hex");

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);

  try {
    const res = await fetch(env.SHOPEE_AFFILIATE_API_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `SHA256 Credential=${env.SHOPEE_AFFILIATE_APP_ID}, Timestamp=${timestamp}, Signature=${signature}`,
      },
      body: payload,
      signal: controller.signal,
    });

    if (!res.ok) {
      logger.warn("shopee-affiliate", "Shopee Affiliate API returned non-200", { status: res.status });
      return null;
    }

    const data = (await res.json()) as {
      data?: { generateShortLink?: { shortLink?: string } };
    };
    return data.data?.generateShortLink?.shortLink ?? null;
  } catch (err) {
    logger.warn("shopee-affiliate", "Shopee Affiliate API call failed", {
      error: err instanceof Error ? err.message : String(err),
    });
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Resolves the compliant purchase URL for a product:
 * - Verifies Shopee Affiliate channel eligibility for Messenger.
 * - If Messenger channel is NOT explicitly approved (SHOPEE_MESSENGER_CHANNEL_APPROVED=false),
 *   returns the registered MSC Computer Store website product URL instead.
 * - Never embeds PSID or customer PII in any affiliate URL.
 */
export async function resolveProductAffiliateLink(
  productId: string,
  subIdInput?: string,
  channel: "messenger" | "website" = "messenger"
): Promise<AffiliateLinkResult | null> {
  const product = await prisma.product.findUnique({ where: { id: productId } });
  if (!product) return null;

  const subId = sanitizeAffiliateSubId(subIdInput);
  const websiteUrl = buildWebsiteProductUrl(product.slug, subId);
  const env = getEnv();

  const disclosureText =
    "หมายเหตุ: ราคาอาจมีการเปลี่ยนแปลงตามช่วงเวลา และ MSC Computer Store อาจได้รับค่าคอมมิชชันจากการแนะนำสินค้า (Lazada Affiliate)";

  const messengerDirectApproved =
    env.LAZADA_MESSENGER_CHANNEL_APPROVED || env.SHOPEE_MESSENGER_CHANNEL_APPROVED;

  // Policy compliance: If sending on Messenger and Messenger channel is not explicitly approved,
  // route customers to the registered MSC Computer Store product page (which has the Lazada buy button).
  if (channel === "messenger" && !messengerDirectApproved) {
    return {
      productId: product.id,
      productName: product.name,
      url: websiteUrl,
      websiteUrl,
      isDirectShopeeAffiliate: false,
      subId,
      disclosureText,
      note: "ส่งลิงก์หน้าสินค้าบนเว็บไซต์ MSC Computer Store พร้อมปุ่มซื้อผ่าน Lazada Affiliate",
    };
  }

  // 1. Existing verified Lazada/Affiliate URL saved on the product
  let directUrl = product.affiliateUrl ?? null;

  // 2. Generate live via Official Lazada Affiliate API when enabled
  if (!directUrl && env.LAZADA_AFFILIATE_ENABLED && product.shopeeItemId) {
    directUrl = await generateLazadaTrackingLink(product.shopeeItemId, subId);
  }

  // 3. Optional fallback to Shopee API if explicitly enabled
  if (!directUrl && env.SHOPEE_AFFILIATE_ENABLED && product.shopeeItemId && product.shopeeShopId) {
    const originUrl = `https://shopee.co.th/product/${product.shopeeShopId}/${product.shopeeItemId}`;
    directUrl = await callOfficialShopeeShortLinkApi(originUrl, [subId, "mscstore"]);
  }

  if (directUrl) {
    return {
      productId: product.id,
      productName: product.name,
      url: directUrl,
      websiteUrl,
      isDirectShopeeAffiliate: true,
      subId,
      disclosureText,
    };
  }

  return {
    productId: product.id,
    productName: product.name,
    url: websiteUrl,
    websiteUrl,
    isDirectShopeeAffiliate: false,
    subId,
    disclosureText,
    note: "ยังไม่ได้เปิดใช้งาน Lazada Affiliate API หรือไม่พบลิงก์ Affiliate ของสินค้านี้ จึงส่งลิงก์เว็บไซต์ร้านแทน",
  };
}

export interface ShopeeSyncedProduct {
  id: string;
  name: string;
  price: number;
  imageUrl: string;
  affiliateUrl: string;
}

/**
 * Automatically fetches real products (with real Shopee images, live prices, and
 * your own Shopee Affiliate offerLink) via Official Shopee Affiliate GraphQL API
 * (`productOfferV2`) using your SHOPEE_AFFILIATE_APP_ID & SHOPEE_AFFILIATE_SECRET.
 */
export async function syncProductsFromShopeeAffiliate(params: {
  keyword: string;
  category?: ProductCategory;
  limit?: number;
}): Promise<{ synced: number; products: ShopeeSyncedProduct[]; error?: string }> {
  const env = getEnv();
  if (!env.SHOPEE_AFFILIATE_ENABLED || !env.SHOPEE_AFFILIATE_APP_ID || !env.SHOPEE_AFFILIATE_SECRET) {
    return {
      synced: 0,
      products: [],
      error:
        "ยังไม่ได้ตั้งค่า SHOPEE_AFFILIATE_APP_ID, SHOPEE_AFFILIATE_SECRET และ SHOPEE_AFFILIATE_ENABLED=true บน Vercel",
    };
  }

  const limit = Math.min(Math.max(params.limit ?? 6, 1), 20);
  const timestamp = Math.floor(Date.now() / 1000);
  const query = `query {
    productOfferV2(keyword: ${JSON.stringify(params.keyword)}, limit: ${limit}, sortType: 2) {
      nodes {
        itemId
        shopId
        shopName
        productName
        priceMin
        imageUrl
        offerLink
        ratingStar
        commissionRate
      }
    }
  }`;
  const payload = JSON.stringify({ query });
  const signature = crypto
    .createHash("sha256")
    .update(`${env.SHOPEE_AFFILIATE_APP_ID}${timestamp}${payload}${env.SHOPEE_AFFILIATE_SECRET}`)
    .digest("hex");

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);

  try {
    const res = await fetch(env.SHOPEE_AFFILIATE_API_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `SHA256 Credential=${env.SHOPEE_AFFILIATE_APP_ID}, Timestamp=${timestamp}, Signature=${signature}`,
      },
      body: payload,
      signal: controller.signal,
    });

    if (!res.ok) {
      return { synced: 0, products: [], error: `Shopee Affiliate API HTTP ${res.status}` };
    }

    const json = (await res.json()) as {
      data?: {
        productOfferV2?: {
          nodes?: Array<{
            itemId?: string | number;
            shopId?: string | number;
            shopName?: string;
            productName?: string;
            priceMin?: string | number;
            imageUrl?: string;
            offerLink?: string;
            ratingStar?: string | number;
            commissionRate?: string | number;
          }>;
        };
      };
      errors?: Array<{ message?: string }>;
    };

    if (json.errors?.length) {
      return {
        synced: 0,
        products: [],
        error: json.errors[0]?.message ?? "Shopee Affiliate GraphQL error",
      };
    }

    const nodes = json.data?.productOfferV2?.nodes ?? [];
    const syncedProducts: ShopeeSyncedProduct[] = [];

    for (const node of nodes) {
      if (!node.itemId || !node.productName || !node.offerLink) continue;
      const itemId = String(node.itemId);
      const shopId = node.shopId ? String(node.shopId) : undefined;
      const sku = `SHOPEE-${itemId}`;
      const slug = `shopee-${itemId}`;
      const price = Number(node.priceMin ?? 0);
      const imageUrl = node.imageUrl || "https://placehold.co/600x400/0f172a/38bdf8?text=Shopee";
      const brand = node.productName.split(/\s+/)[0]?.slice(0, 30) || "Shopee";

      const saved = await prisma.product.upsert({
        where: { sku },
        update: {
          name: node.productName,
          price,
          imageUrl,
          shopName: node.shopName || "Shopee Official",
          shopeeItemId: itemId,
          shopeeShopId: shopId,
          affiliateUrl: node.offerLink,
          rating: node.ratingStar ? Number(node.ratingStar) : null,
          commissionRate: node.commissionRate ? Number(node.commissionRate) : null,
          priceUpdatedAt: new Date(),
          isActive: true,
        },
        create: {
          sku,
          slug,
          name: node.productName,
          brand,
          category: params.category ?? ProductCategory.LAPTOP,
          price,
          imageUrl,
          description: `${node.productName} (ดึงข้อมูลและลิงก์ Affiliate อัตโนมัติจากบัญชี Shopee Affiliate)`,
          specs: { source: "SHOPEE_AFFILIATE_API", keyword: params.keyword },
          rating: node.ratingStar ? Number(node.ratingStar) : null,
          shopName: node.shopName || "Shopee Official",
          shopeeItemId: itemId,
          shopeeShopId: shopId,
          affiliateUrl: node.offerLink,
          commissionRate: node.commissionRate ? Number(node.commissionRate) : null,
          isActive: true,
        },
      });

      syncedProducts.push({
        id: saved.id,
        name: saved.name,
        price: Number(saved.price),
        imageUrl: saved.imageUrl,
        affiliateUrl: saved.affiliateUrl ?? node.offerLink,
      });
    }

    return { synced: syncedProducts.length, products: syncedProducts };
  } catch (err) {
    return {
      synced: 0,
      products: [],
      error: err instanceof Error ? err.message : String(err),
    };
  } finally {
    clearTimeout(timer);
  }
}
