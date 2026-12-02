import { z } from "zod";

const envSchema = z.object({
  DATABASE_URL: z.string().min(1).default("postgresql://msc_user:msc_pass@localhost:5432/msc_store?schema=public"),
  REDIS_URL: z.string().min(1).default("redis://localhost:6379"),
  AUTH_SECRET: z.string().min(1).default("dev-only-secret-change-in-production-32bytes"),
  APP_URL: z.string().url().default("http://localhost:3000"),
  ENCRYPTION_KEY: z
    .string()
    .regex(/^[0-9a-fA-F]{64}$/, "ENCRYPTION_KEY must be 64 hex characters (32 bytes)")
    .default("0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"),

  // Meta / Facebook
  META_APP_ID: z.string().optional().default(""),
  META_APP_SECRET: z.string().optional().default(""),
  META_GRAPH_API_VERSION: z.string().default("v21.0"),
  META_VERIFY_TOKEN: z.string().default("msc_verify_token"),
  META_PAGE_ID: z.string().optional().default(""),
  META_PAGE_ACCESS_TOKEN: z.string().optional().default(""),
  MESSENGER_ENABLED: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
  COMMENT_AUTOMATION_ENABLED: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),

  // AI Providers
  AI_PROVIDER: z
    .enum(["groq", "openai", "ollama", "gemini", "openai-compatible", "custom"])
    .default("ollama"),
  AI_MODEL: z.string().default("llama3.1:8b"),
  AI_API_KEY: z.string().optional().default(""),
  AI_BASE_URL: z.string().optional().default(""),
  GROQ_API_KEY: z.string().optional().default(""),
  OPENAI_API_KEY: z.string().optional().default(""),
  GEMINI_API_KEY: z.string().optional().default(""),
  OLLAMA_BASE_URL: z.string().default("http://localhost:11434"),
  OLLAMA_MODEL: z.string().default("llama3.1:8b"),

  // Lazada Affiliate Open Platform API (Primary)
  LAZADA_APP_KEY: z.string().optional().default(""),
  LAZADA_APP_SECRET: z.string().optional().default(""),
  LAZADA_USER_TOKEN: z.string().optional().default(""),
  LAZADA_API_URL: z.string().default("https://api.lazada.co.th/rest"),
  LAZADA_AFFILIATE_ENABLED: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
  LAZADA_MESSENGER_CHANNEL_APPROVED: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),

  // Legacy Shopee Affiliate (Optional)
  SHOPEE_AFFILIATE_APP_ID: z.string().optional().default(""),
  SHOPEE_AFFILIATE_SECRET: z.string().optional().default(""),
  SHOPEE_AFFILIATE_API_URL: z
    .string()
    .default("https://open-api.affiliate.shopee.co.th/graphql"),
  SHOPEE_AFFILIATE_ENABLED: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
  SHOPEE_MESSENGER_CHANNEL_APPROVED: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
});

export type AppEnv = z.infer<typeof envSchema>;

let cachedEnv: AppEnv | null = null;

export function getEnv(): AppEnv {
  if (cachedEnv) return cachedEnv;
  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    console.warn("[env] Validation warnings, using defaults where missing:", parsed.error.flatten().fieldErrors);
    cachedEnv = envSchema.parse({});
    return cachedEnv;
  }
  cachedEnv = parsed.data;
  return cachedEnv;
}

export function resetEnvCache(): void {
  cachedEnv = null;
}
