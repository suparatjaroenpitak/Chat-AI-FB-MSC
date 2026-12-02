import { redactSecrets } from "./crypto";

type LogLevel = "info" | "warn" | "error" | "debug";

function formatLog(level: LogLevel, module: string, message: string, meta?: Record<string, unknown>) {
  const payload = {
    timestamp: new Date().toISOString(),
    level,
    module,
    message: redactSecrets(message),
    ...(meta ? { meta: JSON.parse(redactSecrets(JSON.stringify(meta))) } : {}),
  };
  return JSON.stringify(payload);
}

export const logger = {
  info(module: string, message: string, meta?: Record<string, unknown>) {
    console.log(formatLog("info", module, message, meta));
  },
  warn(module: string, message: string, meta?: Record<string, unknown>) {
    console.warn(formatLog("warn", module, message, meta));
  },
  error(module: string, message: string, meta?: Record<string, unknown>) {
    console.error(formatLog("error", module, message, meta));
  },
  debug(module: string, message: string, meta?: Record<string, unknown>) {
    if (process.env.NODE_ENV !== "production") {
      console.debug(formatLog("debug", module, message, meta));
    }
  },
};
