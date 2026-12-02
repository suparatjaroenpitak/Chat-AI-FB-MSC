import crypto from "crypto";
import { getEnv } from "../env";
import { prisma } from "../prisma";
import { logger } from "../logger";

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
    "หมายเหตุ: ราคาอาจมีการเปลี่ยนแปลงตามช่วงเวลา และ MSC Computer Store อาจได้รับค่าคอมมิชชันจากการแนะนำสินค้า (Affiliate)";

  // Policy compliance: If sending on Messenger and Messenger channel is not approved by Shopee Affiliate,
  // route customers to the registered MSC Computer Store product page instead.
  if (channel === "messenger" && !env.SHOPEE_MESSENGER_CHANNEL_APPROVED) {
    return {
      productId: product.id,
      productName: product.name,
      url: websiteUrl,
      websiteUrl,
      isDirectShopeeAffiliate: false,
      subId,
      disclosureText,
      note: "ส่งลิงก์หน้าสินค้าบนเว็บไซต์ MSC Computer Store (รอการอนุมัติช่องทาง Messenger Direct Affiliate)",
    };
  }

  // If product has existing verified affiliateUrl or Shopee item/shop IDs, generate via official API
  let directUrl = product.affiliateUrl ?? null;

  if (!directUrl && product.shopeeItemId && product.shopeeShopId) {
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
    note: "ยังไม่ได้เปิดใช้งาน Shopee Affiliate API หรือไม่พบลิงก์ Affiliate ของสินค้านี้ จึงส่งลิงก์เว็บไซต์ร้านแทน",
  };
}
