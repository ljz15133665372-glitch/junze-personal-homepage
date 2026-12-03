import { handleFeedback, sendJson } from "../server/api.mjs";

export default async function handler(req, res) {
  if (req.method !== "POST") {
    sendJson(res, 405, { ok: false, error: "只支持 POST" });
    return;
  }

  try {
    const payload =
      req.body && typeof req.body === "object" ? req.body : undefined;
    await handleFeedback(req, res, payload);
  } catch (error) {
    console.error("[api/feedback]", error);
    if (!res.headersSent) {
      sendJson(res, 500, { ok: false, error: "服务器内部错误" });
    } else {
      res.end();
    }
  }
}
