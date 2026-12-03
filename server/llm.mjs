import { config } from "./config.mjs";

function endpoint() {
  return `${config.baseUrl}/chat/completions`;
}

function headers() {
  return {
    "Content-Type": "application/json",
    Authorization: `Bearer ${config.apiKey}`
  };
}

function friendlyError(status, body) {
  let detail = "";
  try {
    const parsed = JSON.parse(body);
    detail = parsed?.error?.message || parsed?.message || "";
  } catch {
    detail = String(body || "").slice(0, 300);
  }

  if (status === 401 || status === 403) {
    return `模型鉴权失败（${status}）。请检查 LLM_API_KEY 是否正确、是否有该模型的权限。${detail ? " " + detail : ""}`;
  }
  if (status === 429) {
    return `模型服务限流或余额不足（429）。请稍后再试，或检查账户余额。${detail ? " " + detail : ""}`;
  }
  if (status >= 500) {
    return `模型服务暂时不可用（${status}）。${detail ? " " + detail : ""}`;
  }
  return `模型请求失败（${status}）。${detail ? " " + detail : ""}`;
}

async function readError(response) {
  const text = await response.text().catch(() => "");
  return friendlyError(response.status, text);
}

/**
 * 一次性取回完整回答。
 *
 * 这里故意不使用流式转发：
 * - 出错时可以在发送响应头之前返回明确的错误码；
 * - 对阿里云函数计算等 Serverless 环境更友好；
 * - 前端仍然按块显示，体验接近打字机。
 */
export async function chatOnce(messages, { signal } = {}) {
  const response = await fetch(endpoint(), {
    method: "POST",
    headers: headers(),
    body: JSON.stringify({
      model: config.model,
      messages,
      temperature: config.temperature,
      max_tokens: config.maxTokens,
      stream: false
    }),
    signal: signal || AbortSignal.timeout(config.timeoutMs)
  });

  if (!response.ok) {
    throw new Error(await readError(response));
  }

  const data = await response.json();
  const content = data?.choices?.[0]?.message?.content;

  if (typeof content !== "string" || !content.trim()) {
    throw new Error("模型返回了空内容");
  }

  return {
    content: content.trim(),
    usage: data.usage || null,
    model: data.model || config.model
  };
}
