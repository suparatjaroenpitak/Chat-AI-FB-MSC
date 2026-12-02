import { ImageResponse } from "next/og";
import { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
): Promise<Response> {
  const { id } = await context.params;
  const product = await prisma.product.findUnique({ where: { id } }).catch(() => null);

  const title = product?.name ?? "MSC Computer Store";
  const brand = product?.brand ?? "IT & PC Hardware";
  const category = product?.category ?? "COMPUTER";
  const price = product ? `฿${Number(product.price).toLocaleString("th-TH")}` : "ราคาพิเศษ";
  const desc = product?.description?.slice(0, 110) ?? "แนะนำคอมพิวเตอร์ โน้ตบุ๊ก และจัดสเปกคอม";

  return new ImageResponse(
    (
      <div
        style={{
          width: "1200px",
          height: "630px",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: "56px",
          background: "linear-gradient(135deg, #090d16 0%, #0f172a 55%, #0c4a6e 100%)",
          color: "#ffffff",
          fontFamily: "sans-serif",
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: "12px",
              fontSize: "24px",
              fontWeight: 700,
              color: "#38bdf8",
            }}
          >
            <span>MSC COMPUTER STORE</span>
          </div>
          <div
            style={{
              background: "rgba(56, 189, 248, 0.18)",
              border: "1px solid rgba(56, 189, 248, 0.5)",
              borderRadius: "999px",
              padding: "8px 22px",
              fontSize: "20px",
              color: "#7dd3fc",
              fontWeight: 700,
            }}
          >
            {category} • {brand}
          </div>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: "18px" }}>
          <div style={{ fontSize: "48px", fontWeight: 800, lineHeight: 1.2, color: "#f8fafc" }}>
            {title}
          </div>
          <div style={{ fontSize: "24px", color: "#cbd5e1", lineHeight: 1.4 }}>{desc}</div>
        </div>

        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end" }}>
          <div style={{ display: "flex", flexDirection: "column" }}>
            <span style={{ fontSize: "20px", color: "#94a3b8" }}>ราคาอัปเดต</span>
            <span style={{ fontSize: "62px", fontWeight: 900, color: "#34d399" }}>{price}</span>
          </div>
          <div
            style={{
              background: "#f97316",
              borderRadius: "16px",
              padding: "16px 32px",
              fontSize: "24px",
              fontWeight: 800,
              color: "#ffffff",
            }}
          >
            ทักแชทเพจ หรือดูรายละเอียดเพิ่มเติม →
          </div>
        </div>
      </div>
    ),
    { width: 1200, height: 630 }
  );
}
