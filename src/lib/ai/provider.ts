import { AIProviderType } from "@prisma/client";
import { getEnv } from "../env";
import { decryptSecret } from "../crypto";
import { prisma } from "../prisma";
import { logger } from "../logger";

export interface ChatMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  toolCallId?: string;
  name?: string;
  imageUrls?: string[];
}

export interface ToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface AICompletionRequest {
  messages: ChatMessage[];
  tools?: ToolDefinition[];
  temperature?: number;
  maxTokens?: number;
  agentKey: string;
  conversationId?: string;
  requireVision?: boolean;
  providerOverride?: AIProviderConfig;
}

export interface AIToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
}

export interface AICompletionResponse {
  content: string;
  toolCalls: AIToolCall[];
  providerName: string;
  model: string;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  estimatedCostUsd: number;
  latencyMs: number;
  usedFallback: boolean;
}

export interface AIProviderConfig {
  id?: string;
  name: string;
  type: AIProviderType;
  model: string;
  baseUrl?: string | null;
  apiKey?: string;
  supportsTools: boolean;
  supportsVision: boolean;
  temperature: number;
  maxTokens: number;
  timeoutMs: number;
  maxRetries: number;
  inputCostPer1M: number;
  outputCostPer1M: number;
}

export function getEnvProviderConfig(): AIProviderConfig {
  const env = getEnv();
  switch (env.AI_PROVIDER) {
    case "groq":
      return {
        name: "Groq (Env)",
        type: AIProviderType.GROQ,
        model: env.AI_MODEL || "llama-3.3-70b-versatile",
        baseUrl: env.AI_BASE_URL || "https://api.groq.com/openai/v1",
        apiKey: env.AI_API_KEY || env.GROQ_API_KEY,
        supportsTools: true,
        supportsVision: false,
        temperature: 0.4,
        maxTokens: 1024,
        timeoutMs: 20000,
        maxRetries: 2,
        inputCostPer1M: 0.59,
        outputCostPer1M: 0.79,
      };
    case "openai":
      return {
        name: "OpenAI (Env)",
        type: AIProviderType.OPENAI,
        model: env.AI_MODEL || "gpt-4o-mini",
        baseUrl: env.AI_BASE_URL || "https://api.openai.com/v1",
        apiKey: env.AI_API_KEY || env.OPENAI_API_KEY,
        supportsTools: true,
        supportsVision: true,
        temperature: 0.4,
        maxTokens: 1024,
        timeoutMs: 25000,
        maxRetries: 2,
        inputCostPer1M: 0.15,
        outputCostPer1M: 0.6,
      };
    case "gemini":
      return {
        name: "Gemini (Env)",
        type: AIProviderType.GEMINI,
        model: env.AI_MODEL || "gemini-2.0-flash",
        baseUrl: env.AI_BASE_URL || "https://generativelanguage.googleapis.com/v1beta/openai",
        apiKey: env.AI_API_KEY || env.GEMINI_API_KEY,
        supportsTools: true,
        supportsVision: true,
        temperature: 0.4,
        maxTokens: 1024,
        timeoutMs: 25000,
        maxRetries: 2,
        inputCostPer1M: 0.1,
        outputCostPer1M: 0.4,
      };
    case "openai-compatible":
    case "custom":
      return {
        name: "Custom OpenAI-Compatible (Env)",
        type: env.AI_PROVIDER === "custom" ? AIProviderType.CUSTOM : AIProviderType.OPENAI_COMPATIBLE,
        model: env.AI_MODEL || "local-model",
        baseUrl: env.AI_BASE_URL || "http://localhost:8000/v1",
        apiKey: env.AI_API_KEY,
        supportsTools: true,
        supportsVision: false,
        temperature: 0.4,
        maxTokens: 1024,
        timeoutMs: 30000,
        maxRetries: 2,
        inputCostPer1M: 0,
        outputCostPer1M: 0,
      };
    case "ollama":
    default:
      return {
        name: "Ollama Local (Env)",
        type: AIProviderType.OLLAMA,
        model: env.OLLAMA_MODEL || env.AI_MODEL || "llama3.1:8b",
        baseUrl: env.OLLAMA_BASE_URL || "http://localhost:11434",
        apiKey: "",
        supportsTools: true,
        supportsVision: false,
        temperature: 0.4,
        maxTokens: 1024,
        timeoutMs: 30000,
        maxRetries: 1,
        inputCostPer1M: 0,
        outputCostPer1M: 0,
      };
  }
}

async function loadActiveProviders(): Promise<{
  primary: AIProviderConfig;
  fallback?: AIProviderConfig;
}> {
  try {
    const dbProviders = await prisma.aIProvider.findMany({
      where: { isActive: true },
      orderBy: [{ isPrimary: "desc" }, { isFallback: "desc" }],
    });

    if (dbProviders.length > 0) {
      const toConfig = (p: (typeof dbProviders)[number]): AIProviderConfig => {
        let apiKey = "";
        if (p.encryptedApiKey) {
          try {
            apiKey = decryptSecret(p.encryptedApiKey);
          } catch {
            apiKey = "";
          }
        }
        const env = getEnv();
        if (!apiKey) {
          if (p.type === "GROQ") apiKey = env.GROQ_API_KEY;
          else if (p.type === "OPENAI") apiKey = env.OPENAI_API_KEY;
          else if (p.type === "GEMINI") apiKey = env.GEMINI_API_KEY;
          else apiKey = env.AI_API_KEY;
        }
        return {
          id: p.id,
          name: p.name,
          type: p.type,
          model: p.model,
          baseUrl: p.baseUrl,
          apiKey,
          supportsTools: p.supportsTools,
          supportsVision: p.supportsVision,
          temperature: p.temperature,
          maxTokens: p.maxTokens,
          timeoutMs: p.timeoutMs,
          maxRetries: p.maxRetries,
          inputCostPer1M: p.inputCostPer1M,
          outputCostPer1M: p.outputCostPer1M,
        };
      };

      const primaryRow = dbProviders.find((p) => p.isPrimary) ?? dbProviders[0]!;
      const fallbackRow = dbProviders.find((p) => p.isFallback && p.id !== primaryRow.id);
      return {
        primary: toConfig(primaryRow),
        fallback: fallbackRow ? toConfig(fallbackRow) : undefined,
      };
    }
  } catch {
    // DB unavailable, use env config
  }

  return { primary: getEnvProviderConfig() };
}

async function callSingleProvider(
  cfg: AIProviderConfig,
  req: AICompletionRequest
): Promise<AICompletionResponse> {
  const start = Date.now();

  if (req.requireVision && !cfg.supportsVision) {
    throw new Error(`Provider ${cfg.name} (${cfg.model}) does not support Vision`);
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), cfg.timeoutMs);

  try {
    if (cfg.type === AIProviderType.OLLAMA) {
      const base = (cfg.baseUrl || "http://localhost:11434").replace(/\/$/, "");
      const body: Record<string, unknown> = {
        model: cfg.model,
        stream: false,
        options: {
          temperature: req.temperature ?? cfg.temperature,
          num_predict: req.maxTokens ?? cfg.maxTokens,
        },
        messages: req.messages.map((m) => ({
          role: m.role === "tool" ? "user" : m.role,
          content: m.content,
        })),
      };

      if (req.tools && req.tools.length > 0 && cfg.supportsTools) {
        body.tools = req.tools.map((t) => ({
          type: "function",
          function: {
            name: t.name,
            description: t.description,
            parameters: t.parameters,
          },
        }));
      }

      const res = await fetch(`${base}/api/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: controller.signal,
      });

      if (!res.ok) {
        throw new Error(`Ollama HTTP ${res.status}: ${await res.text()}`);
      }

      const data = (await res.json()) as {
        message?: {
          content?: string;
          tool_calls?: Array<{ function?: { name: string; arguments: Record<string, unknown> } }>;
        };
        prompt_eval_count?: number;
        eval_count?: number;
      };

      const latencyMs = Date.now() - start;
      const promptTokens = data.prompt_eval_count ?? 0;
      const completionTokens = data.eval_count ?? 0;
      const toolCalls: AIToolCall[] = (data.message?.tool_calls ?? []).map((tc, i) => ({
        id: `ollama_tc_${i}`,
        name: tc.function?.name ?? "",
        arguments: tc.function?.arguments ?? {},
      }));

      return {
        content: data.message?.content ?? "",
        toolCalls,
        providerName: cfg.name,
        model: cfg.model,
        promptTokens,
        completionTokens,
        totalTokens: promptTokens + completionTokens,
        estimatedCostUsd: 0,
        latencyMs,
        usedFallback: false,
      };
    }

    // OpenAI / Groq / Gemini OpenAI-compatible / Custom endpoint
    if (!cfg.apiKey && cfg.type !== AIProviderType.CUSTOM && cfg.type !== AIProviderType.OPENAI_COMPATIBLE) {
      throw new Error(`Missing API key for provider ${cfg.name}`);
    }

    const base = (cfg.baseUrl || "https://api.openai.com/v1").replace(/\/$/, "");
    const payload: Record<string, unknown> = {
      model: cfg.model,
      temperature: req.temperature ?? cfg.temperature,
      max_tokens: req.maxTokens ?? cfg.maxTokens,
      messages: req.messages.map((m) => {
        if (m.imageUrls && m.imageUrls.length > 0 && cfg.supportsVision) {
          return {
            role: m.role,
            content: [
              { type: "text", text: m.content },
              ...m.imageUrls.map((url) => ({ type: "image_url", image_url: { url } })),
            ],
          };
        }
        return {
          role: m.role,
          content: m.content,
          ...(m.toolCallId ? { tool_call_id: m.toolCallId } : {}),
        };
      }),
    };

    if (req.tools && req.tools.length > 0 && cfg.supportsTools) {
      payload.tools = req.tools.map((t) => ({
        type: "function",
        function: {
          name: t.name,
          description: t.description,
          parameters: t.parameters,
        },
      }));
      payload.tool_choice = "auto";
    }

    const res = await fetch(`${base}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(cfg.apiKey ? { Authorization: `Bearer ${cfg.apiKey}` } : {}),
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    if (!res.ok) {
      throw new Error(`${cfg.name} HTTP ${res.status}: ${await res.text()}`);
    }

    const data = (await res.json()) as {
      choices?: Array<{
        message?: {
          content?: string | null;
          tool_calls?: Array<{
            id: string;
            function: { name: string; arguments: string };
          }>;
        };
      }>;
      usage?: {
        prompt_tokens?: number;
        completion_tokens?: number;
        total_tokens?: number;
      };
    };

    const latencyMs = Date.now() - start;
    const choice = data.choices?.[0]?.message;
    const promptTokens = data.usage?.prompt_tokens ?? 0;
    const completionTokens = data.usage?.completion_tokens ?? 0;
    const totalTokens = data.usage?.total_tokens ?? promptTokens + completionTokens;
    const estimatedCostUsd =
      (promptTokens / 1_000_000) * cfg.inputCostPer1M +
      (completionTokens / 1_000_000) * cfg.outputCostPer1M;

    const toolCalls: AIToolCall[] = (choice?.tool_calls ?? []).map((tc) => {
      let args: Record<string, unknown> = {};
      try {
        args = JSON.parse(tc.function.arguments || "{}");
      } catch {
        args = {};
      }
      return {
        id: tc.id,
        name: tc.function.name,
        arguments: args,
      };
    });

    return {
      content: choice?.content ?? "",
      toolCalls,
      providerName: cfg.name,
      model: cfg.model,
      promptTokens,
      completionTokens,
      totalTokens,
      estimatedCostUsd,
      latencyMs,
      usedFallback: false,
    };
  } finally {
    clearTimeout(timeout);
  }
}

async function logUsage(
  cfg: AIProviderConfig,
  req: AICompletionRequest,
  res: Partial<AICompletionResponse>,
  success: boolean,
  errorMessage?: string
): Promise<void> {
  try {
    await prisma.aIUsageLog.create({
      data: {
        providerId: cfg.id ?? null,
        providerName: cfg.name,
        model: cfg.model,
        agentKey: req.agentKey,
        conversationId: req.conversationId ?? null,
        promptTokens: res.promptTokens ?? 0,
        completionTokens: res.completionTokens ?? 0,
        totalTokens: res.totalTokens ?? 0,
        estimatedCostUsd: res.estimatedCostUsd ?? 0,
        latencyMs: res.latencyMs ?? 0,
        success,
        errorMessage: errorMessage ?? null,
      },
    });
  } catch {
    // Non-fatal
  }
}

/**
 * Generates an AI completion with retry, timeout, fallback provider,
 * usage/cost logging, and graceful fallback indicator.
 */
export async function generateAICompletion(
  req: AICompletionRequest
): Promise<AICompletionResponse | null> {
  const { primary, fallback } = req.providerOverride
    ? { primary: req.providerOverride, fallback: undefined }
    : await loadActiveProviders();

  const candidates = [primary, ...(fallback ? [fallback] : [])];

  for (let idx = 0; idx < candidates.length; idx++) {
    const provider = candidates[idx]!;
    const attempts = Math.max(1, provider.maxRetries);

    for (let attempt = 1; attempt <= attempts; attempt++) {
      try {
        const result = await callSingleProvider(provider, req);
        result.usedFallback = idx > 0;
        await logUsage(provider, req, result, true);
        return result;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        logger.warn("ai-provider", `Provider ${provider.name} attempt ${attempt}/${attempts} failed`, {
          error: msg,
          agentKey: req.agentKey,
        });
        if (attempt === attempts) {
          await logUsage(provider, req, {}, false, msg);
        }
      }
    }
  }

  return null;
}
