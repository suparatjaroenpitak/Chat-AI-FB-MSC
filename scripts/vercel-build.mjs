import { execSync } from "child_process";

function run(cmd, env = process.env) {
  console.log(`\n▶ ${cmd}`);
  execSync(cmd, { stdio: "inherit", env });
}

const resolvedDbUrl =
  process.env.DATABASE_URL ||
  process.env.POSTGRES_PRISMA_URL ||
  process.env.POSTGRES_URL ||
  process.env.STORAGE_DATABASE_URL ||
  process.env.STORAGE_POSTGRES_PRISMA_URL ||
  process.env.STORAGE_POSTGRES_URL ||
  process.env.NEON_DATABASE_URL ||
  "";

const buildEnv = {
  ...process.env,
  ...(resolvedDbUrl ? { DATABASE_URL: resolvedDbUrl } : {}),
};

run("npx prisma generate", buildEnv);

const isVercel = Boolean(process.env.VERCEL);
const hasRemoteDb =
  Boolean(resolvedDbUrl) &&
  !resolvedDbUrl.includes("localhost") &&
  !resolvedDbUrl.includes("127.0.0.1");

if (isVercel && hasRemoteDb) {
  console.log("\n🚀 Vercel deployment with remote PostgreSQL detected — pushing schema & seeding...");
  run("npx prisma db push --skip-generate --accept-data-loss", buildEnv);
  run("npx tsx prisma/seed.ts", buildEnv);
} else if (isVercel) {
  console.log("\n⚠️ Vercel detected but no remote DATABASE_URL / POSTGRES_URL found in environment.");
}

run("npx next build", buildEnv);
