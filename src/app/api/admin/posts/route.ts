import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getEnv } from "@/lib/env";
import {
  autoPickAndPublishRandomPost,
  generateProductPostCaption,
  publishToFacebookPage,
} from "@/lib/messenger/page-poster";

export async function GET(): Promise<NextResponse> {
  try {
    const posts = await prisma.pagePost.findMany({
      orderBy: { createdAt: "desc" },
      take: 30,
    });
    return NextResponse.json({ posts });
  } catch (err) {
    return NextResponse.json(
      { posts: [], error: err instanceof Error ? err.message : String(err) },
      { status: 200 }
    );
  }
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  const body = (await req.json()) as {
    action: "GENERATE_CAPTION" | "PUBLISH_NOW" | "SCHEDULE" | "AUTO_RANDOM_PUBLISH";
    productId?: string;
    pageId?: string;
    caption?: string;
    imageUrl?: string;
    linkUrl?: string;
    scheduledAt?: string;
  };

  try {
    if (body.action === "AUTO_RANDOM_PUBLISH") {
      const res = await autoPickAndPublishRandomPost(body.pageId);
      return NextResponse.json(res, { status: res.status === "PUBLISHED" ? 200 : 400 });
    }

    if (body.action === "GENERATE_CAPTION" && body.productId) {
      const generated = await generateProductPostCaption(body.productId);
      return NextResponse.json(generated);
    }

    const env = getEnv();
    const pageId = body.pageId || env.META_PAGE_ID || "SIMULATOR_PAGE_001";
    const caption = String(body.caption ?? "").trim();
    if (!caption) {
      return NextResponse.json({ error: "กรุณาระบุข้อความโพสต์" }, { status: 400 });
    }

    if (body.action === "SCHEDULE") {
      const scheduledAt = body.scheduledAt ? new Date(body.scheduledAt) : new Date(Date.now() + 3600_000);
      const saved = await prisma.pagePost.create({
        data: {
          pageId,
          productId: body.productId ?? null,
          caption,
          imageUrl: body.imageUrl ?? null,
          linkUrl: body.linkUrl ?? null,
          status: "SCHEDULED",
          scheduledAt,
        },
      });
      return NextResponse.json({ post: saved });
    }

    if (body.action === "PUBLISH_NOW") {
      const pub = await publishToFacebookPage({
        pageId,
        caption,
        imageUrl: body.imageUrl,
        linkUrl: body.linkUrl,
      });

      const saved = await prisma.pagePost.create({
        data: {
          pageId,
          productId: body.productId ?? null,
          caption,
          imageUrl: body.imageUrl ?? null,
          linkUrl: body.linkUrl ?? null,
          status: pub.success ? "PUBLISHED" : "FAILED",
          publishedAt: pub.success ? new Date() : null,
          externalPostId: pub.externalPostId ?? null,
          permalinkUrl: pub.permalinkUrl ?? null,
          errorMessage: pub.error ?? null,
        },
      });

      return NextResponse.json({ post: saved, publishResult: pub }, { status: pub.success ? 200 : 400 });
    }

    return NextResponse.json({ error: "Unsupported action" }, { status: 400 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 }
    );
  }
}
