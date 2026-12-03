import { config } from "./config.mjs";

const buckets = new Map();

export function clientKey(req) {
  const forwarded = req.headers["x-forwarded-for"];
  if (typeof forwarded === "string" && forwarded.trim()) {
    return forwarded.split(",")[0].trim();
  }
  return req.socket.remoteAddress || "unknown";
}

export function checkRateLimit(key) {
  const now = Date.now();
  const windowMs = 60_000;
  const limit = config.rateLimitPerMinute;

  const list = (buckets.get(key) || []).filter((t) => now - t < windowMs);

  if (list.length >= limit) {
    const oldest = list[0];
    const retryAfter = Math.max(1, Math.ceil((windowMs - (now - oldest)) / 1000));
    buckets.set(key, list);
    return { allowed: false, retryAfter };
  }

  list.push(now);
  buckets.set(key, list);

  // 防止 Map 无限增长。
  if (buckets.size > 5000) {
    for (const [k, v] of buckets) {
      if (!v.length || now - v[v.length - 1] > windowMs) buckets.delete(k);
    }
  }

  return { allowed: true, retryAfter: 0 };
}

/**
 * 只接受 user / assistant，system 由服务器统一生成。
 * 限制轮数与长度，防止上下文膨胀和超长请求。
 */
export function sanitizeMessages(input) {
  if (!Array.isArray(input)) {
    return { ok: false, error: "messages 必须是数组" };
  }

  const cleaned = input
    .filter((m) => m && (m.role === "user" || m.role === "assistant"))
    .map((m) => ({
      role: m.role,
      content: typeof m.content === "string" ? m.content.trim() : ""
    }))
    .filter((m) => m.content.length > 0);

  if (!cleaned.length) {
    return { ok: false, error: "消息不能为空" };
  }

  if (cleaned[cleaned.length - 1].role !== "user") {
    return { ok: false, error: "最后一条消息必须来自用户" };
  }

  const recent = cleaned.slice(-config.maxTurns);

  let total = 0;
  for (const message of recent) {
    if (message.content.length > config.maxInputChars) {
      return {
        ok: false,
        error: `单条消息不能超过 ${config.maxInputChars} 个字符`
      };
    }
    total += message.content.length;
  }

  if (total > config.maxTotalChars) {
    return {
      ok: false,
      error: `对话总长度不能超过 ${config.maxTotalChars} 个字符，请刷新页面重新开始`
    };
  }

  return { ok: true, messages: recent };
}
