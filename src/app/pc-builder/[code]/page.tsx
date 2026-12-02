import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import Link from "next/link";
import type { CompatibilityReport, PcBuildPartSummary } from "@/lib/pc-builder/compatibility";

export default async function PcBuildSharePage({
  params,
}: {
  params: Promise<{ code: string }>;
}) {
  const { code } = await params;
  const build = await prisma.pcBuild.findUnique({ where: { shareCode: code } }).catch(() => null);
  if (!build) notFound();

  const parts = (build.partsJson as unknown as PcBuildPartSummary[]) ?? [];
  const compat = build.compatibilityReport as unknown as CompatibilityReport;

  return (
    <div className="mx-auto max-w-4xl px-6 py-12">
      <Link href="/admin" className="text-xs text-sky-400 hover:underline">
        ← MSC Computer Store PC Builder
      </Link>
      <div className="mt-4 rounded-2xl border border-slate-800 bg-slate-900 p-8">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 pb-6">
          <div>
            <span className="text-xs font-mono text-sky-400">BUILD CODE: {build.shareCode}</span>
            <h1 className="mt-1 text-2xl font-bold text-white">{build.title}</h1>
          </div>
          <div className="text-right">
            <div className="text-xs text-slate-400">ราคารวมประมาณ</div>
            <div className="text-3xl font-extrabold text-emerald-400">
              ฿{Number(build.totalPrice).toLocaleString("th-TH")}
            </div>
          </div>
        </div>

        <div className="mt-6 rounded-xl border border-slate-800 bg-slate-950 p-4 text-sm">
          <div className="font-semibold text-white">
            ผลตรวจสอบความเข้ากันได้:{" "}
            <span className={compat?.compatible ? "text-emerald-400" : "text-rose-400"}>
              {compat?.compatible ? "เข้ากันได้ทั้งหมด" : "พบข้อควรแก้ไข"}
            </span>
          </div>
          <p className="mt-1 text-xs text-slate-400">
            กำลังไฟประเมิน: ~{compat?.estimatedWattage ?? 0}W | แนะนำ PSU:{" "}
            {compat?.recommendedPsuWattage ?? 550}W+
          </p>
        </div>

        <div className="mt-6 divide-y divide-slate-800">
          {parts.map((pt) => (
            <div key={pt.productId} className="flex items-center justify-between gap-4 py-4">
              <div>
                <span className="rounded bg-slate-800 px-2 py-0.5 text-[11px] font-semibold text-sky-300">
                  {pt.category}
                </span>
                <div className="mt-1 text-sm font-medium text-white">{pt.name}</div>
              </div>
              <div className="flex items-center gap-4">
                <div className="text-sm font-bold text-emerald-400">
                  ฿{pt.price.toLocaleString("th-TH")}
                </div>
                <a
                  href={pt.purchaseUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-sky-500"
                >
                  สั่งซื้อชิ้นนี้
                </a>
              </div>
            </div>
          ))}
        </div>

        <p className="mt-6 text-xs text-slate-400">
          หมายเหตุ: ราคาสินค้าอาจเปลี่ยนแปลงตามช่วงเวลา และ MSC Computer Store อาจได้รับค่าคอมมิชชันจากการแนะนำสินค้า (Affiliate)
        </p>
      </div>
    </div>
  );
}
