import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { config, hasApiKey, ROOT } from "./config.mjs";
import { getSystemPrompt } from "./persona.mjs";
import { answerWithFaq, faqSize, boundaryCount } from "./fallback.mjs";
import { chatOnce } from "./llm.mjs";
import { checkRateLimit, clientKey, sanitizeMessages } from "./security.mjs";

const WEB_DIR = path.join(ROOT, "web");
const FEEDBACK_DIR = path.join(ROOT, "data");
const FEEDBACK_FILE = path.join(FEEDBACK_DIR, "feedback.jsonl");

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2"
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function applyCommonHeaders(res) {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("X-Frame-Options", "SAMEORIGIN");

  if (config.allowedOrigin) {
    res.setHeader("Access-Control-Allow-Origin", config.allowedOrigin);
    res.setHeader("Vary", "Origin");
  }
}

function sendJson(res, status, data) {
  applyCommonHeaders(res);
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(data));
}

function readBody(req, limit = 64 * 1024) {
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

function serveStatic(req, res, pathname) {
  let relative = pathname === "/" ? "index.html" : pathname.slice(1);

  try {
    relative = decodeURIComponent(relative);
  } catch {
    sendJson(res, 400, { ok: false, error: "无效路径" });
    return;
  }

  if (relative.includes("\0") || relative.includes("..")) {
    sendJson(res, 400, { ok: false, error: "无效路径" });
    return;
  }

  const file = path.resolve(WEB_DIR, relative);
  if (!file.startsWith(WEB_DIR + path.sep) && file !== WEB_DIR) {
    sendJson(res, 403, { ok: false, error: "禁止访问" });
    return;
  }

  fs.stat(file, (err, stat) => {
    if (err || !stat.isFile()) {
      sendJson(res, 404, { ok: false, error: "页面不存在" });
      return;
    }

    const ext = path.extname(file).toLowerCase();

    applyCommonHeaders(res);
    res.statusCode = 200;
    res.setHeader("Content-Type", MIME[ext] || "application/octet-stream");
    res.setHeader(
      "Cache-Control",
      ext === ".html" ? "no-cache" : "public, max-age=300"
    );
    res.setHeader("Content-Length", stat.size);

    fs.createReadStream(file).pipe(res);
  });
}

function sseStart(res) {
  applyCommonHeaders(res);
  res.statusCode = 200;
  res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");
  res.flushHeaders();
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

async function handleChat(req, res) {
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
    payload = JSON.parse(await readBody(req));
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

function handleHealth(req, res) {
  sendJson(res, 200, {
    ok: true,
    mode: hasApiKey() ? "llm" : "fallback",
    model: hasApiKey() ? config.publicModelName : "local-faq",
    faq: faqSize(),
    boundaries: boundaryCount(),
    uptime: Math.round(process.uptime())
  });
}

async function handleFeedback(req, res) {
  let payload;
  try {
    payload = JSON.parse(await readBody(req, 16 * 1024));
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
    fs.mkdirSync(FEEDBACK_DIR, { recursive: true });
    fs.appendFileSync(FEEDBACK_FILE, JSON.stringify(entry) + "\n", "utf8");
  } catch (error) {
    console.error("[feedback] 写入失败:", error);
    sendJson(res, 500, { ok: false, error: "反馈暂时无法保存，请稍后再试" });
    return;
  }

  sendJson(res, 200, { ok: true, id: entry.id });
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);
  const pathname = url.pathname;

  if (req.method === "OPTIONS") {
    applyCommonHeaders(res);
    res.statusCode = 204;
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");
    res.end();
    return;
  }

  if (pathname === "/api/chat") {
    if (req.method !== "POST") {
      sendJson(res, 405, { ok: false, error: "只支持 POST" });
      return;
    }
    handleChat(req, res).catch((error) => {
      console.error("[chat] 未捕获错误:", error);
      if (!res.headersSent) {
        sendJson(res, 500, { ok: false, error: "服务器内部错误" });
      } else {
        res.end();
      }
    });
    return;
  }

  if (pathname === "/api/health") {
    handleHealth(req, res);
    return;
  }

  if (pathname === "/api/feedback") {
    if (req.method !== "POST") {
      sendJson(res, 405, { ok: false, error: "只支持 POST" });
      return;
    }
    handleFeedback(req, res).catch((error) => {
      console.error("[feedback] 未捕获错误:", error);
      if (!res.headersSent) {
        sendJson(res, 500, { ok: false, error: "服务器内部错误" });
      } else {
        res.end();
      }
    });
    return;
  }

  if (pathname.startsWith("/api/")) {
    sendJson(res, 404, { ok: false, error: "接口不存在" });
    return;
  }

  if (req.method !== "GET" && req.method !== "HEAD") {
    sendJson(res, 405, { ok: false, error: "只支持 GET" });
    return;
  }

  serveStatic(req, res, pathname);
});

server.listen(config.port, config.host, () => {
  const mode = hasApiKey() ? `LLM (${config.model})` : "本地 FAQ 降级模式（未配置 LLM_API_KEY）";
  console.log("");
  console.log("  小镜 · 数字分身服务已启动");
  console.log(`  地址: http://${config.host}:${config.port}`);
  console.log(`  模式: ${mode}`);
  console.log(`  FAQ: ${faqSize()} 条 / 边界: ${boundaryCount()} 条`);
  console.log("");
});

function shutdown() {
  console.log("\n正在关闭服务...");
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 3000).unref();
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
