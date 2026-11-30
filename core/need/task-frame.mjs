import { normalizeSpace } from "../util/text.mjs";

const BOILERPLATE = /Your final answer is delivered automatically|The parent does not receive your full transcript|Include the result and relevant evidence/i;
const CHECKPOINT = /^\[dsh-mnemon:[^\]]*\]|Bounded completed checkpoint|checkpoint event \d+/i;
const DELEGATED = /(?:你是|作为)[^。；\n]{0,60}(?:subagent|子代理|子\s*Agent)|独立工作区|delegated\s+(?:review|task)|\[dsh-mnemon:/i;
const BACKGROUND = /^(背景|上下文|context|previous|checkpoint|说明：)/i;
const GOAL = /(任务|目标|请|需要|实现|设计|修复|分析|调查|评估|制定|完成|编写|构建|验证|排查)/;
const ASK = /(返回|给出|说明|总结|交付|提供|回答|告诉我|确认|报告|列出|比较)/;
const CONSTRAINT = /(必须|不能|不要|禁止|只能|仅|不得|务必|至少|最多)/;
const DELIVERABLE = /(交付|输出|返回|报告|总结|文档|文件|结果)/;

function splitSentences(text) {
  return String(text ?? "")
    .split(/(?<=[。！？!?；;])|\n+/)
    .map((s) => normalizeSpace(s))
    .filter(Boolean);
}

export function isCheckpointMessage(text) {
  return CHECKPOINT.test(String(text ?? "").trim());
}

export function isDelegatedMessage(text) {
  return DELEGATED.test(String(text ?? "").trim());
}

/**
 * Build a task frame from a long user message. The first 160 characters are
 * usually background; the decisions live in the goal/ask/constraint sentences
 * near the end. This is deliberately extractive: it never invents a task.
 */
export function extractTaskFrame(text) {
  let body = String(text ?? "").replace(/\r/g, "");
  // Delegated-checkpoint envelopes are machine summaries, not a user task.
  body = body.replace(/^\[dsh-mnemon:[^\]]*\][^\n]*\n?/i, "");
  const sentences = splitSentences(body).filter((s) => !BOILERPLATE.test(s));
  const foreground = sentences.filter((s) => !BACKGROUND.test(s));
  const goal = foreground.find((s) => GOAL.test(s) && !ASK.test(s) && !CONSTRAINT.test(s)) ?? "";
  // A trailing instruction clause can contain 回答 (ASK) and would otherwise
  // replace the actual question, losing the subject ("recallMaxTokens 是多少？
  // 只回答数字。" must keep the first sentence). Prefer a sentence that ends in
  // a question mark, then fall back to the ASK verb.
  const explicitQuestion = [...foreground].reverse().find((s) => /[?？]$/.test(s));
  const ask = explicitQuestion ?? [...foreground].reverse().find((s) => ASK.test(s)) ?? "";
  // "先做 X，然后再回答：问题？" is one sentence because the colon does not
  // terminate it. Keep only the question after the last colon so the subject
  // is not lost to the instruction prefix.
  const askTail = (() => {
    const idx = Math.max(ask.lastIndexOf("："), ask.lastIndexOf(":"));
    if (idx >= 0 && /[?？]$/.test(ask)) return normalizeSpace(ask.slice(idx + 1));
    return ask;
  })();
  const constraints = foreground.filter((s) => CONSTRAINT.test(s)).slice(0, 4);
  const deliverable = foreground.filter((s) => DELIVERABLE.test(s)).slice(-2);
  const parts = [];
  for (const p of [goal, askTail]) {
    if (p && !parts.includes(p)) parts.push(p);
  }
  if (!parts.length && foreground.length) parts.push(foreground[0]);
  const question = normalizeSpace(parts.join("；")).slice(0, 600);
  return {
    goal: goal.slice(0, 400),
    ask: ask.slice(0, 400),
    question: question || normalizeSpace(body).slice(0, 300),
    constraints,
    deliverable,
    checkpoint: isCheckpointMessage(text),
    delegated: isDelegatedMessage(text),
    backgroundChars: Math.max(0, String(text ?? "").length - question.length)
  };
}

export function toolQuestion({ taskSummary = "", tool = "", args = "", detail = "", outcome = "" } = {}) {
  if (outcome === "start") {
    const task = normalizeSpace(taskSummary).slice(0, 160);
    const intent = normalizeSpace(args || detail).slice(0, 200);
    return normalizeSpace(`任务：${task || "当前任务"}；即将执行工具 ${tool}：${intent || "无描述"}；需要哪些历史条件或限制？`).slice(0, 500);
  }
  if (outcome === "success" && detail) {
    const task = normalizeSpace(taskSummary).slice(0, 160);
    const observed = normalizeSpace(detail).slice(0, 200);
    return normalizeSpace(`任务：${task || "当前任务"}；新观察：${observed}；下一步决策需要哪些已知条件或事实依据？`).slice(0, 500);
  }
  const task = normalizeSpace(taskSummary).slice(0, 160);
  const action = normalizeSpace(args).slice(0, 120);
  const why = normalizeSpace(detail).slice(0, 160);
  if (outcome === "error") return normalizeSpace(`任务：${task || "当前任务"}；工具 ${tool} 失败：${why || action}`).slice(0, 400);
  return normalizeSpace(`任务：${task || "当前任务"}；工具 ${tool} 的结果：${why || action}`).slice(0, 400);
}