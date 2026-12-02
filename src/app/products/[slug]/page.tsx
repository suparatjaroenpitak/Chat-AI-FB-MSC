import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { getEnv } from "@/lib/env";
import { resolveProductAffiliateLink } from "@/lib/affiliate/shopee";
import Link from "next/link";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const product = await prisma.product.findUnique({ where: { slug } }).catch(() => null);
  if (!product) return { title: "MSC Computer Store" };

  const base = getEnv().APP_URL.replace(/\/$/, "");
  const ogImage =
    product.imageUrl && !product.imageUrl.includes("placehold.co")
      ? product.imageUrl
      : `${base}/api/og/product/${encodeURIComponent(product.id)}`;

  return {
    title: `${product.name} | ฿${Number(product.price).toLocaleString("th-TH")} — MSC Computer Store`,
    description: product.description,
    openGraph: {
      title: `${product.name} — ฿${Number(product.price).toLocaleString("th-TH")}`,
      description: product.description,
      images: [{ url: ogImage, width: 1200, height: 630, alt: product.name }],
    },
  };
}

export default async function ProductDetailPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const product = await prisma.product.findUnique({ where: { slug } }).catch(() => null);
  if (!product) notFound();

  const aff = await resolveProductAffiliateLink(product.id, "facebookpage", "website");
  const specs = (product.specs ?? {}) as Record<string, unknown>;
  const hasRealAffiliate = Boolean(aff?.isDirectShopeeAffiliate && aff.url);

  return (
    <div className="mx-auto max-w-4xl px-6 py-12">
      <Link href="/admin" className="text-xs text-sky-400 hover:underline">
        ← MSC Computer Store
      </Link>
      <div className="mt-4 grid gap-8 rounded-2xl border border-slate-800 bg-slate-900 p-8 md:grid-cols-2">
        <div className="flex items-center justify-center overflow-hidden rounded-xl border border-slate-800 bg-slate-950 p-2">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={product.imageUrl}
            alt={product.name}
            className="max-h-96 w-full rounded-lg object-contain"
          />
        </div>
        <div className="space-y-4">
          <div className="inline-block rounded-full bg-sky-500/15 px-3 py-1 text-xs font-medium text-sky-300">
            {product.category} • {product.brand}
          </div>
          <h1 className="text-2xl font-bold text-white">{product.name}</h1>
          <p className="text-3xl font-extrabold text-emerald-400">
            ฿{Number(product.price).toLocaleString("th-TH")}
          </p>
          <p className="text-sm text-slate-300">{product.description}</p>
          <div className="rounded-xl border border-slate-800 bg-slate-950 p-4">
            <h2 className="mb-2 text-xs font-semibold uppercase text-slate-400">สเปกสินค้า</h2>
            <dl className="grid grid-cols-2 gap-2 text-xs">
              {Object.entries(specs).map(([k, v]) => (
                <div key={k}>
                  <dt className="text-slate-400">{k}</dt>
                  <dd className="font-medium text-slate-100">
                    {Array.isArray(v) ? v.join(", ") : String(v)}
                  </dd>
                </div>
              ))}
            </dl>
          </div>

          {hasRealAffiliate ? (
            <a
              href={`/api/go/${product.id}?subId=facebookpage`}
              target="_blank"
              rel="noopener noreferrer"
              className="block w-full rounded-xl bg-gradient-to-r from-blue-600 to-pink-600 px-5 py-3.5 text-center text-sm font-bold text-white shadow-lg shadow-blue-600/20 transition hover:opacity-90"
            >
              🛒 กดซื้อผ่าน Lazada (รับประกันของแท้)
            </a>
          ) : (
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200">
              สินค้านี้ยังไม่ได้ผูกลิงก์ Lazada Affiliate ของร้าน — แอดมินสามารถใส่ลิงก์หรือกดดึงอัตโนมัติได้ที่หน้า{" "}
              <Link href="/admin" className="underline font-semibold">
                Admin → Product Catalog &amp; Affiliate
              </Link>
            </div>
          )}

          <p className="text-xs text-slate-400">
            อัปเดตราคาล่าสุด: {product.priceUpdatedAt.toLocaleDateString("th-TH")} •
            ราคาอาจเปลี่ยนแปลงได้ • MSC Computer Store อาจได้รับค่าคอมมิชชันจากการแนะนำสินค้า
            (Affiliate)
          </p>
        </div>
      </div>
    </div>
  );
}
