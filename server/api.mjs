import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import { config, hasApiKey, ROOT } from "./config.mjs";
import { getSystemPrompt } from "./persona.mjs";
import { answerWithFaq, faqSize, boundaryCount } from "./fallback.mjs";
import { chatOnce } from "./llm.mjs";
import { checkRateLimit, clientKey, sanitizeMessages } from "./security.mjs";

const FEEDBACK_FILE = process.env.VERCEL
  ? path.join(os.tmpdir(), "feedback.jsonl")
  : path.join(ROOT, "data", "feedback.jsonl");

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function applyCommonHeaders(res) {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("X-Frame-Options", "SAMEORIGIN");

  if (config.allowedOrigin) {
    res.setHeader("Access-Control-Allow-Origin", config.allowedOrigin);
    res.setHeader("Vary", "Origin");
  }
}

export function sendJson(res, status, data) {
  applyCommonHeaders(res);
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(data));
}

export function readBody(req, limit = 64 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];

    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new Error("请求体过大"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function sseStart(res) {
  applyCommonHeaders(res);
  res.statusCode = 200;
  res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");
  if (typeof res.flushHeaders === "function") res.flushHeaders();
}

function sseSend(res, payload) {
  res.write(`data: ${JSON.stringify(payload)}\n\n`);
}

async function streamAnswer(res, answer, meta) {
  sseStart(res);
  sseSend(res, { type: "meta", ...meta });

  const size = /[\u4e00-\u9fff]/.test(answer) ? 4 : 10;
  for (let i = 0; i < answer.length; i += size) {
    if (res.writableEnded || res.destroyed) return;
    sseSend(res, { type: "delta", text: answer.slice(i, i + size) });
    await sleep(14);
  }

  sseSend(res, { type: "done" });
  res.end();
}

export async function handleChat(req, res, payloadOverride) {
  const key = clientKey(req);
  const limit = checkRateLimit(key);

  if (!limit.allowed) {
    res.setHeader("Retry-After", String(limit.retryAfter));
    sendJson(res, 429, {
      ok: false,
      error: `请求有点频繁，请 ${limit.retryAfter} 秒后再试。`
    });
    return;
  }

  let payload;
  try {
    payload =
      payloadOverride && typeof payloadOverride === "object"
        ? payloadOverride
        : JSON.parse(await readBody(req));
  } catch (error) {
    sendJson(res, 400, { ok: false, error: error.message || "请求格式错误" });
    return;
  }

  const cleaned = sanitizeMessages(payload.messages);
  if (!cleaned.ok) {
    sendJson(res, 400, { ok: false, error: cleaned.error });
    return;
  }

  const stream = payload.stream !== false;
  const question = cleaned.messages[cleaned.messages.length - 1].content;

  const baseMeta = {
    mode: hasApiKey() ? "llm" : "fallback",
    model: hasApiKey() ? config.publicModelName : "local-faq"
  };

  if (!hasApiKey()) {
    const local = answerWithFaq(question);
    if (stream) {
      await streamAnswer(res, local.answer, { ...baseMeta, matched: local.matchedId });
    } else {
      sendJson(res, 200, {
        ok: true,
        answer: local.answer,
        ...baseMeta,
        matched: local.matchedId
      });
    }
    return;
  }

  const messages = [
    { role: "system", content: getSystemPrompt() },
    ...cleaned.messages
  ];

  let result;
  let error = null;

  try {
    result = await chatOnce(messages);
  } catch (err) {
    error = err;
  }

  if (error) {
    const local = answerWithFaq(question);
    const message = error.name === "TimeoutError"
      ? "模型响应超时，请稍后再试。"
      : error.message;

    if (!config.fallbackEnabled) {
      sendJson(res, 502, { ok: false, error: message });
      return;
    }

    const meta = {
      mode: "fallback-error",
      model: "local-faq",
      error: message
    };

    if (stream) {
      await streamAnswer(res, local.answer, meta);
    } else {
      sendJson(res, 200, {
        ok: true,
        answer: local.answer,
        ...meta,
        matched: local.matchedId
      });
    }
    return;
  }

  const meta = {
    mode: "llm",
    model: config.publicModelName,
    usage: result.usage
  };

  if (stream) {
    await streamAnswer(res, result.content, meta);
  } else {
    sendJson(res, 200, { ok: true, answer: result.content, ...meta });
  }
}

export function handleHealth(req, res) {
  sendJson(res, 200, {
    ok: true,
    mode: hasApiKey() ? "llm" : "fallback",
    model: hasApiKey() ? config.publicModelName : "local-faq",
    faq: faqSize(),
    boundaries: boundaryCount(),
    uptime: Math.round(process.uptime())
  });
}

export async function handleFeedback(req, res, payloadOverride) {
  let payload;
  try {
    payload =
      payloadOverride && typeof payloadOverride === "object"
        ? payloadOverride
        : JSON.parse(await readBody(req, 16 * 1024));
  } catch (error) {
    sendJson(res, 400, { ok: false, error: error.message || "请求格式错误" });
    return;
  }

  const name = String(payload.name || "").trim().slice(0, 40);
  const contact = String(payload.contact || "").trim().slice(0, 80);
  const message = String(payload.message || "").trim();

  if (!message) {
    sendJson(res, 400, { ok: false, error: "反馈内容不能为空" });
    return;
  }

  if (message.length > 2000) {
    sendJson(res, 400, { ok: false, error: "反馈内容不能超过 2000 字" });
    return;
  }

  const entry = {
    id: crypto.randomUUID(),
    at: new Date().toISOString(),
    name,
    contact,
    message
  };

  try {
    fs.mkdirSync(path.dirname(FEEDBACK_FILE), { recursive: true });
    fs.appendFileSync(FEEDBACK_FILE, JSON.stringify(entry) + "\n", "utf8");
  } catch (error) {
    console.error("[feedback] 写入失败:", error);
    sendJson(res, 500, { ok: false, error: "反馈暂时无法保存，请稍后再试" });
    return;
  }

  sendJson(res, 200, { ok: true, id: entry.id });
}
