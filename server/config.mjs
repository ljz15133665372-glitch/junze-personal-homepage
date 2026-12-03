import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/**
 * 极简 .env 读取：只支持 KEY=VALUE、# 注释和成对引号。
 * 不引入 dotenv，减少部署依赖。
 */
function loadDotEnv(file) {
  if (!fs.existsSync(file)) return;

  const text = fs.readFileSync(file, "utf8");

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;

    const eq = line.indexOf("=");
    if (eq === -1) continue;

    const key = line.slice(0, eq).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    if (process.env[key] !== undefined) continue;

    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }

    process.env[key] = value;
  }
}

loadDotEnv(path.join(ROOT, ".env"));

function bool(value, fallback) {
  if (value === undefined || value === "") return fallback;
  return ["1", "true", "yes", "on"].includes(String(value).toLowerCase());
}

function int(value, fallback) {
  const parsed = Number.parseInt(value ?? "", 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export const config = {
  port: int(process.env.PORT, 8787),
  host: process.env.HOST || "127.0.0.1",

  apiKey: process.env.LLM_API_KEY || "",
  baseUrl: (process.env.LLM_BASE_URL || "https://api.deepseek.com/v1").replace(/\/+$/, ""),
  model: process.env.LLM_MODEL || "deepseek-chat",
  temperature: Number.parseFloat(process.env.LLM_TEMPERATURE || "0.6"),
  maxTokens: int(process.env.LLM_MAX_TOKENS, 700),
  timeoutMs: int(process.env.LLM_TIMEOUT_MS, 60000),

  // 没有 Key 或调用失败时，是否退回本地 FAQ。
  fallbackEnabled: bool(process.env.FALLBACK_ENABLED, true),

  rateLimitPerMinute: int(process.env.RATE_LIMIT_PER_MINUTE, 20),
  maxInputChars: int(process.env.MAX_INPUT_CHARS, 1000),
  maxTotalChars: int(process.env.MAX_TOTAL_CHARS, 12000),
  maxTurns: int(process.env.MAX_TURNS, 16),

  // 允许的前端来源；为空时只允许同源。
  allowedOrigin: process.env.ALLOWED_ORIGIN || "",

  // 公开状态页显示的模型名，避免暴露内部配置。
  publicModelName: process.env.PUBLIC_MODEL_NAME || "digital-twin"
};

export const hasApiKey = () => Boolean(config.apiKey);
