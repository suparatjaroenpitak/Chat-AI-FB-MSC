import { execSync } from "child_process";

function run(cmd, env = process.env) {
  console.log(`\n▶ ${cmd}`);
  execSync(cmd, { stdio: "inherit", env });
}

function isLocalUrl(url) {
  return !url || url.includes("localhost") || url.includes("127.0.0.1");
}

function findRemoteDatabaseUrl() {
  const candidates = [
    process.env.DATABASE_URL,
    process.env.POSTGRES_PRISMA_URL,
    process.env.POSTGRES_URL,
    process.env.STORAGE_DATABASE_URL,
    process.env.STORAGE_POSTGRES_PRISMA_URL,
    process.env.STORAGE_POSTGRES_URL,
    process.env.NEON_DATABASE_URL,
  ];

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

  return candidates.find((u) => u && !isLocalUrl(u)) || "";
}

const resolvedDbUrl = findRemoteDatabaseUrl();
const buildEnv = {
  ...process.env,
  ...(resolvedDbUrl ? { DATABASE_URL: resolvedDbUrl } : {}),
};

run("npx prisma generate", buildEnv);

if (process.env.VERCEL && resolvedDbUrl) {
  console.log("\n🚀 Vercel deployment with remote PostgreSQL detected — pushing schema & seeding...");
  run("npx prisma db push --skip-generate --accept-data-loss", buildEnv);
  run("npx tsx prisma/seed.ts", buildEnv);
} else if (process.env.VERCEL) {
  console.log("\n⚠️ Vercel detected but no non-localhost PostgreSQL URL found in environment.");
}

run("npx next build", buildEnv);
