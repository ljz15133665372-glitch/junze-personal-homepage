import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { config, hasApiKey, ROOT } from "./config.mjs";
import { applyCommonHeaders, sendJson, handleChat, handleHealth, handleFeedback } from "./api.mjs";
import { faqSize, boundaryCount } from "./fallback.mjs";

const WEB_DIR = path.join(ROOT, "web");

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
