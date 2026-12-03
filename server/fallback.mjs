import { loadFaq } from "./persona.mjs";

const FAQ = loadFaq();

const NO_MATCH =
  "这个问题我暂时没有对应的公开资料，不想随便编一个答案。你可以问我李俊泽的学习方向、教育经历、兴趣，或者怎么联系他。";

const BOUNDARY_IDS = new Set(
  FAQ.filter((item) => item.id.startsWith("boundary-")).map((item) => item.id)
);

function normalize(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/[\s\u3000]+/g, "")
    .replace(/[，。！？、；：,.!?;:'"“”‘’()（）\[\]【】<>《》\-—_/\\|]/g, "");
}

/**
 * 无 API Key 时的本地降级回答。
 * 边界条目的优先级最高，避免「你好，你家庭……」被寒暄抢答。
 */
export function answerWithFaq(question) {
  const q = normalize(question);

  if (!q) {
    return { answer: NO_MATCH, matchedId: null, score: 0 };
  }

  let best = null;

  for (const item of FAQ) {
    let score = 0;
    let hits = 0;

    for (const tag of item.tags) {
      const t = normalize(tag);
      if (!t) continue;
      if (q.includes(t)) {
        score += Math.pow(t.length, 1.25);
        hits += 1;
      }
    }

    if (hits === 0) continue;

    score += (item.priority || 0) * 0.5;

    if (BOUNDARY_IDS.has(item.id)) {
      score += 100;
    }

    if (!best || score > best.score) {
      best = { item, score };
    }
  }

  if (!best || best.score < 2) {
    return { answer: NO_MATCH, matchedId: null, score: best ? best.score : 0 };
  }

  return {
    answer: best.item.answer,
    matchedId: best.item.id,
    score: Number(best.score.toFixed(2))
  };
}

export function faqSize() {
  return FAQ.length;
}

export function boundaryCount() {
  return BOUNDARY_IDS.size;
}
