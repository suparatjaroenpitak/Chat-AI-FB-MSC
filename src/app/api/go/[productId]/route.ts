import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { resolveProductAffiliateLink, sanitizeAffiliateSubId } from "@/lib/affiliate/shopee";

/**
 * GET /api/go/[productId]?subId=facebookpage
 * Records a measurable AffiliateClick in PostgreSQL, then 302 redirects
 * directly to the verified Shopee Affiliate URL belonging to your Shopee Affiliate account.
 * NEVER embeds PSID or customer PII in the target URL.
 */
export async function GET(
  req: NextRequest,
  context: { params: Promise<{ productId: string }> }
): Promise<NextResponse> {
  const { productId } = await context.params;
  const { searchParams } = new URL(req.url);
  const subId = sanitizeAffiliateSubId(searchParams.get("subId") ?? "facebookpage");

  const aff = await resolveProductAffiliateLink(productId, subId, "website");
  if (!aff) {
    return NextResponse.json({ error: "Product not found" }, { status: 404 });
  }

  // Only redirect to external Shopee Affiliate URL if it's a real configured/API-generated affiliate link
  const targetUrl = aff.isDirectShopeeAffiliate ? aff.url : aff.websiteUrl;

  try {
    await prisma.affiliateClick.create({
      data: {
        productId: aff.productId,
        subId: aff.subId,
        source: "website_product_page",
        targetUrl,
        converted: false,
      },
    });
  } catch {
    // Non-fatal: still redirect customer cleanly
  }

  return NextResponse.redirect(targetUrl, { status: 302 });
}
