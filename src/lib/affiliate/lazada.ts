import crypto from "crypto";
import { ProductCategory } from "@prisma/client";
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

export function sanitizeLazadaSubId(rawSubId?: string): AllowedSubId {
  const normalized = (rawSubId ?? "messenger").toLowerCase().replace(/[^a-z0-9_-]/g, "");
  return ALLOWED_SUB_IDS.has(normalized) ? (normalized as AllowedSubId) : "messenger";
}

/**
 * Official Lazada Open Platform HMAC-SHA256 Request Signing Algorithm:
 * 1. Sort all parameters alphabetically by key (excluding `sign`)
 * 2. Concatenate: apiPath + key1 + value1 + key2 + value2 ...
 * 3. Compute HMAC-SHA256 with App Secret and convert to UPPERCASE hex.
 */
export function signLazadaRequest(
  apiPath: string,
  params: Record<string, string>,
  appSecret: string
): string {
  const sortedKeys = Object.keys(params)
    .filter((k) => k !== "sign" && params[k] !== undefined)
    .sort();
  let concatStr = apiPath;
  for (const key of sortedKeys) {
    concatStr += `${key}${params[key]}`;
  }
  return crypto.createHmac("sha256", appSecret).update(concatStr).digest("hex").toUpperCase();
}

async function callLazadaOpenApi<T>(
  apiPath: string,
  extraParams: Record<string, string>
): Promise<{ ok: boolean; data?: T; error?: string }> {
  const env = getEnv();
  if (!env.LAZADA_APP_KEY || !env.LAZADA_APP_SECRET || !env.LAZADA_USER_TOKEN) {
    return {
      ok: false,
      error:
        "ยังไม่ได้ตั้งค่า LAZADA_APP_KEY, LAZADA_APP_SECRET และ LAZADA_USER_TOKEN บน Vercel",
    };
  }

  const params: Record<string, string> = {
    app_key: env.LAZADA_APP_KEY,
    timestamp: String(Date.now()),
    sign_method: "sha256",
    userToken: env.LAZADA_USER_TOKEN,
    ...extraParams,
  };
  params.sign = signLazadaRequest(apiPath, params, env.LAZADA_APP_SECRET);

  const queryStr = new URLSearchParams(params).toString();
  const base = env.LAZADA_API_URL.replace(/\/$/, "");
  const url = `${base}${apiPath}?${queryStr}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);

  try {
    const res = await fetch(url, { method: "GET", signal: controller.signal });
    const json = (await res.json()) as {
      code?: string;
      message?: string;
      result?: { success?: boolean; data?: T; message?: string };
      data?: T;
    };

    if (!res.ok || (json.code && json.code !== "0")) {
      return {
        ok: false,
        error: json.message || json.result?.message || `Lazada API error (code: ${json.code ?? res.status})`,
      };
    }

    return { ok: true, data: json.result?.data ?? json.data };
  } catch (err) {
    logger.warn("lazada-affiliate", "Lazada Open API call failed", {
      apiPath,
      error: err instanceof Error ? err.message : String(err),
    });
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Generates an official Lazada Affiliate tracking link from a Lazada product URL or ID
 * with a clean non-PII subAffId (never embeds PSID or customer data).
 */
export async function generateLazadaTrackingLink(
  inputUrlOrId: string,
  subIdInput?: string
): Promise<string | null> {
  const env = getEnv();
  if (!env.LAZADA_AFFILIATE_ENABLED) return null;

  const subId = sanitizeLazadaSubId(subIdInput);
  const res = await callLazadaOpenApi<{
    urlBatchGetLinkInfoList?: Array<{ regularPromotionLink?: string; promotionLink?: string }>;
    promotionLink?: string;
  }>("/marketing/getlink", {
    inputType: inputUrlOrId.startsWith("http") ? "url" : "productId",
    inputValue: inputUrlOrId,
    subAffId: subId,
  });

  if (!res.ok || !res.data) return null;
  return (
    res.data.promotionLink ??
    res.data.urlBatchGetLinkInfoList?.[0]?.regularPromotionLink ??
    res.data.urlBatchGetLinkInfoList?.[0]?.promotionLink ??
    null
  );
}

export interface LazadaSyncedProduct {
  id: string;
  name: string;
  price: number;
  imageUrl: string;
  affiliateUrl: string;
}

/**
 * Automatically fetches real Lazada products (with real images, live prices, and
 * your own Lazada Affiliate tracking links) via Official Lazada Open Platform API
 * (`/marketing/product/feed`).
 */
export async function syncProductsFromLazadaAffiliate(params: {
  keyword: string;
  category?: ProductCategory;
  limit?: number;
}): Promise<{ synced: number; products: LazadaSyncedProduct[]; error?: string }> {
  const env = getEnv();
  if (!env.LAZADA_AFFILIATE_ENABLED || !env.LAZADA_APP_KEY || !env.LAZADA_APP_SECRET || !env.LAZADA_USER_TOKEN) {
    return {
      synced: 0,
      products: [],
      error:
        "ยังไม่ได้ตั้งค่า LAZADA_APP_KEY, LAZADA_APP_SECRET, LAZADA_USER_TOKEN และ LAZADA_AFFILIATE_ENABLED=true บน Vercel",
    };
  }

  const limit = Math.min(Math.max(params.limit ?? 6, 1), 20);
  const res = await callLazadaOpenApi<
    Array<{
      productId?: string | number;
      productName?: string;
      discountPrice?: string | number;
      price?: string | number;
      pictures?: string[];
      imageUrl?: string;
      promotionLink?: string;
      regularPromotionLink?: string;
      brandName?: string;
      sellerName?: string;
      totalCommissionRate?: string | number;
    }>
  >("/marketing/product/feed", {
    offerType: "1",
    limit: String(limit),
    page: "1",
    keyword: params.keyword,
  });

  if (!res.ok || !Array.isArray(res.data)) {
    return { synced: 0, products: [], error: res.error ?? "ไม่พบข้อมูลสินค้าจาก Lazada API" };
  }

  const syncedProducts: LazadaSyncedProduct[] = [];

  for (const item of res.data) {
    if (!item.productId || !item.productName) continue;
    const itemId = String(item.productId);
    const sku = `LAZADA-${itemId}`;
    const slug = `lazada-${itemId}`;
    const price = Number(item.discountPrice ?? item.price ?? 0);
    const imageUrl =
      item.pictures?.[0] ||
      item.imageUrl ||
      "https://placehold.co/600x400/0f172a/38bdf8?text=Lazada";

    let affiliateUrl = item.promotionLink || item.regularPromotionLink || "";
    if (!affiliateUrl) {
      affiliateUrl = (await generateLazadaTrackingLink(itemId, "facebookpage")) ?? "";
    }
    if (!affiliateUrl) continue;

    const brand = item.brandName || item.productName.split(/\s+/)[0]?.slice(0, 30) || "Lazada";

    const saved = await prisma.product.upsert({
      where: { sku },
      update: {
        name: item.productName,
        price,
        imageUrl,
        shopName: item.sellerName || "Lazada Official",
        shopeeItemId: itemId,
        affiliateUrl,
        commissionRate: item.totalCommissionRate ? Number(item.totalCommissionRate) : null,
        priceUpdatedAt: new Date(),
        isActive: true,
      },
      create: {
        sku,
        slug,
        name: item.productName,
        brand,
        category: params.category ?? ProductCategory.LAPTOP,
        price,
        imageUrl,
        description: `${item.productName} (ดึงข้อมูลและลิงก์ Affiliate อัตโนมัติจากบัญชี Lazada Affiliate)`,
        specs: { source: "LAZADA_AFFILIATE_API", keyword: params.keyword },
        shopName: item.sellerName || "Lazada Official",
        shopeeItemId: itemId,
        affiliateUrl,
        commissionRate: item.totalCommissionRate ? Number(item.totalCommissionRate) : null,
        isActive: true,
      },
    });

    syncedProducts.push({
      id: saved.id,
      name: saved.name,
      price: Number(saved.price),
      imageUrl: saved.imageUrl,
      affiliateUrl: saved.affiliateUrl ?? affiliateUrl,
    });
  }

  return { synced: syncedProducts.length, products: syncedProducts };
}
