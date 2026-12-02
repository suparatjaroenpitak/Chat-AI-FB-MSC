import { PrismaClient } from "@prisma/client";

function isLocalUrl(url?: string): boolean {
  if (!url) return true;
  return url.includes("localhost") || url.includes("127.0.0.1");
}

export function resolveDatabaseUrl(): string | undefined {
  const isVercel = Boolean(process.env.VERCEL);

  // Ordered priority candidates
  const candidates = [
    process.env.DATABASE_URL,
    process.env.POSTGRES_PRISMA_URL,
    process.env.POSTGRES_URL,
    process.env.STORAGE_DATABASE_URL,
    process.env.STORAGE_POSTGRES_PRISMA_URL,
    process.env.STORAGE_POSTGRES_URL,
    process.env.NEON_DATABASE_URL,
  ];

  // Also scan any custom-prefixed Vercel Storage env vars (e.g., *_DATABASE_URL, *_POSTGRES_URL)
  for (const [key, val] of Object.entries(process.env)) {
    if (
      val &&
      (key.endsWith("_DATABASE_URL") ||
        key.endsWith("_POSTGRES_PRISMA_URL") ||
        key.endsWith("_POSTGRES_URL"))
    ) {
      candidates.push(val);
    }
  }

  for (const url of candidates) {
    if (!url) continue;
    if (isVercel && isLocalUrl(url)) continue;
    return url;
  }

  return process.env.DATABASE_URL;
}

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
};

const resolvedUrl = resolveDatabaseUrl();

export const prisma =
  globalForPrisma.prisma ??
  new PrismaClient({
    ...(resolvedUrl ? { datasources: { db: { url: resolvedUrl } } } : {}),
    log: process.env.NODE_ENV === "development" ? ["warn", "error"] : ["error"],
  });

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.prisma = prisma;
}
