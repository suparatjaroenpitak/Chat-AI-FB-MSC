import { ImageResponse } from "next/og";
import { NextRequest } from "next/server";

export async function GET(req: NextRequest): Promise<Response> {
  const { searchParams } = new URL(req.url);
  const title = (searchParams.get("title") || "AI & Technology Daily Update").slice(0, 110);
  const tag = (searchParams.get("tag") || "AI & TECH NEWS").slice(0, 32);
  const subtitle = (
    searchParams.get("subtitle") || "อัปเดตเทรนด์ปัญญาประดิษฐ์และเทคโนโลยีที่น่าจับตามอง"
  ).slice(0, 130);

  const dateStr = new Date().toLocaleDateString("th-TH", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Bangkok",
  });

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
          background: "linear-gradient(135deg, #060b18 0%, #0f172a 50%, #1e1b4b 100%)",
          color: "#ffffff",
          fontFamily: "sans-serif",
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              background: "rgba(56, 189, 248, 0.16)",
              border: "1px solid rgba(56, 189, 248, 0.55)",
              borderRadius: "999px",
              padding: "10px 26px",
              fontSize: "22px",
              fontWeight: 700,
              color: "#7dd3fc",
            }}
          >
            {tag}
          </div>
          <div style={{ fontSize: "22px", color: "#94a3b8", fontWeight: 600 }}>{dateStr}</div>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: "20px" }}>
          <div style={{ fontSize: "52px", fontWeight: 800, lineHeight: 1.22, color: "#f8fafc" }}>
            {title}
          </div>
          <div style={{ fontSize: "26px", color: "#cbd5e1", lineHeight: 1.45 }}>{subtitle}</div>
        </div>

        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            borderTop: "1px solid rgba(148, 163, 184, 0.25)",
            paddingTop: "24px",
          }}
        >
          <div style={{ fontSize: "24px", fontWeight: 700, color: "#38bdf8" }}>
            MSC AI &amp; Tech Insights
          </div>
          <div style={{ fontSize: "20px", color: "#94a3b8" }}>
            ข่าวสาร AI • นวัตกรรม • เทคโนโลยีประจำวัน
          </div>
        </div>
      </div>
    ),
    { width: 1200, height: 630 }
  );
}
