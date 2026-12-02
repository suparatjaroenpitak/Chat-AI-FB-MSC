import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "MSC AI Messenger Automation System | MSC Computer Store",
  description:
    "AI Sales Agent, PC Builder, Shopee Affiliate Automation & Meta Messenger Platform Management for MSC Computer Store",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="th" className="dark">
      <body className="min-h-screen bg-slate-950 text-slate-100 antialiased">{children}</body>
    </html>
  );
}
