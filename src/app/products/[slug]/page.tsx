import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { resolveProductAffiliateLink } from "@/lib/affiliate/shopee";
import Link from "next/link";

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

  return (
    <div className="mx-auto max-w-4xl px-6 py-12">
      <Link href="/admin" className="text-xs text-sky-400 hover:underline">
        ← MSC Computer Store
      </Link>
      <div className="mt-4 grid gap-8 rounded-2xl border border-slate-800 bg-slate-900 p-8 md:grid-cols-2">
        <div>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={product.imageUrl}
            alt={product.name}
            className="w-full rounded-xl border border-slate-800 object-cover"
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
          {aff?.isDirectShopeeAffiliate && (
            <a
              href={aff.url}
              target="_blank"
              rel="noopener noreferrer"
              className="block w-full rounded-xl bg-orange-500 px-5 py-3 text-center text-sm font-bold text-white hover:bg-orange-400"
            >
              ซื้อผ่าน Shopee Affiliate
            </a>
          )}
          <p className="text-xs text-slate-400">
            อัปเดตราคาล่าสุด: {product.priceUpdatedAt.toLocaleDateString("th-TH")} • ราคาอาจเปลี่ยนแปลงได้ •
            MSC Computer Store อาจได้รับค่าคอมมิชชันจากการแนะนำสินค้า (Affiliate)
          </p>
        </div>
      </div>
    </div>
  );
}
