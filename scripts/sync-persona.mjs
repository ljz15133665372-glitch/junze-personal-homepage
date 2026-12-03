import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PERSONA_DIR = path.join(ROOT, "persona");
const OUT = path.join(ROOT, "server", "persona-data.mjs");

const DOCS = [
  ["00-identity.md", "身份与基本信息"],
  ["01-experience.md", "个人经历与教育背景"],
  ["02-research-learning.md", "研究方向与学习状态"],
  ["03-views-interests.md", "观点、兴趣与日常"],
  ["05-style-guide.md", "说话风格"]
];

function read(file) {
  const full = path.join(PERSONA_DIR, file);
  return fs.existsSync(full) ? fs.readFileSync(full, "utf8").trim() : "";
}

const docs = DOCS.map(([file, title]) => ({ file, title, content: read(file) })).filter(
  (item) => item.content
);

const boundaries = read("04-boundaries.md");

const faq = fs
  .readFileSync(path.join(PERSONA_DIR, "faq.jsonl"), "utf8")
  .split(/\r?\n/)
  .map((line) => line.trim())
  .filter(Boolean)
  .map((line) => {
    try {
      return JSON.parse(line);
    } catch {
      return null;
    }
  })
  .filter((item) => item && item.id && Array.isArray(item.tags) && item.answer);

const body = `// 自动生成，请勿手改。运行 node scripts/sync-persona.mjs 重新生成。
// 目的：把 persona/ 资料编译进代码，保证 Vercel Serverless 打包时不会丢文件。

export const PERSONA_DOCS = ${JSON.stringify(docs, null, 2)};

export const PERSONA_BOUNDARIES = ${JSON.stringify(boundaries)};

export const FAQ_ITEMS = ${JSON.stringify(faq, null, 2)};
`;

fs.writeFileSync(OUT, body, "utf8");

console.log(`已生成 ${path.relative(ROOT, OUT)}: docs=${docs.length}, faq=${faq.length}, boundaries=${boundaries ? "yes" : "no"}`);
