import { execSync } from "child_process";

function run(cmd) {
  console.log(`\n▶ ${cmd}`);
  execSync(cmd, { stdio: "inherit" });
}

run("npx prisma generate");

const isVercel = Boolean(process.env.VERCEL);
const dbUrl = process.env.DATABASE_URL || "";
const hasRemoteDb = Boolean(dbUrl) && !dbUrl.includes("localhost") && !dbUrl.includes("127.0.0.1");

if (isVercel && hasRemoteDb) {
  console.log("\n🚀 Vercel deployment with remote PostgreSQL detected — pushing schema & seeding...");
  run("npx prisma db push --skip-generate --accept-data-loss");
  run("npx tsx prisma/seed.ts");
}

run("npx next build");
