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
    knowledgeGaps: extractKnowledgeGaps(text),
    backgroundChars: Math.max(0, String(text ?? "").length - question.length)
  };
}


// An explicit statement that a fact is omitted from the prompt and must be
// retrieved is a task-level knowledge gap. This is deliberately generic: it
// recognizes the speech act, not any task id, fact id, or numeric band.
const KNOWLEDGE_GAP_EN = /(?:\b(?:not|isn't|aren't|is not|are not)\s+(?:repeated|included|provided|listed|documented|given|spelled out)\b|\b(?:retrieve|look up|consult|search|check)\b[^.;]{0,100}\b(?:knowledge|memory|documentation|docs|project decision)\b|\bif you (?:do not|don't) (?:already )?know\b)/i;
const KNOWLEDGE_GAP_ZH = /(?:(?:未|没有|不再|不)(?:在)?(?:本)?(?:提示|任务|消息|文档)?(?:中|里)?(?:重复|给出|提供|包含|列出|说明)|(?:请|可|需|应|可以)?(?:从|在|查|检索|查询)[^。；\n]{0,30}(?:知识|记忆|文档|资料|项目约定|项目知识)|(?:如果|如|若)(?:你)?(?:不|未)(?:确定|知道|了解))/;
const GENERIC_GAP_FOCUS = /^(?:knowledge|information|project knowledge|protocol knowledge|project protocol|project decision|project convention|details?|values?|ranges?|bands?|rules?|conventions?|约定|知识|信息|数值|区间|范围|规则|细节|项目约定|项目知识|项目决策)$/i;

function normalizeGapFocus(raw) {
  let s = normalizeSpace(raw ?? "")
    .replace(/\b\d+\b/g, " ")
    .replace(/^(?:the|a|an|this|that|these|those|该|本|这个|这些|那些)\s+/i, "")
    .replace(/\b(?:numeric|numerical|exact|specific|detailed|full|complete|precise|actual|concrete|particular|relevant)\b/gi, " ")
    .replace(/(?:具体|详细|完整|精确|准确|实际|数值|数字|各个|所有|相关|上述)/g, " ")
    .replace(/\s+(?:bands?|values?|ranges?|numbers?|thresholds?|limits?|details?|rules?|conventions?|knowledge|information|docs?|documentation|decisions?)\s*$/i, " ")
    .replace(/(?:区间|范围|数值|值|数字|阈值|界限|边界|规则|约定|知识|信息|细节|内容|决定|决策)$/g, " ")
    .replace(/[的\s,，;；:：\-]+$/g, "")
    .trim();
  if (!s || GENERIC_GAP_FOCUS.test(s) || s.length < 2) return null;
  if (/(?:检索|查询|知识库|不确定|不知道|retrieve|search|consult)/i.test(s)) return null;
  return s.slice(0, 80);
}

function gapFocusFromSentence(sentence) {
  const s = normalizeSpace(sentence);
  // Prefer the grammatical subject before the copula / "属于" / omission verb.
  const subject = s.match(/^(.{2,180}?)(?:\s+(?:are|is|was|were)\b|(?:属于|是|为|作为|未|没有|不(?:再)?(?:重复|给出|提供|包含|列出|说明)))/i)?.[1]
    ?? s.split(/[，,；;]/)[0];
  return normalizeGapFocus(subject);
}

function gapAttribute(focus, gap) {
  const tail = String(focus ?? "").match(/([A-Za-z][A-Za-z0-9_.-]{1,40})\s*$/)?.[1];
  return tail ?? gap;
}

/**
 * Detect explicit task-level knowledge gaps. Returns only sentences that say a
 * fact was omitted and should be retrieved; ordinary task prose is ignored.
 */
export function extractKnowledgeGaps(text) {
  const body = String(text ?? "").replace(/\r/g, "");
  // English prose ends sentences with ". " while the shared splitter is tuned
  // for CJK punctuation. Split both here without changing the task frame.
  const sentences = body.split(/(?<=[。！？!?；;])\s*|\n+|(?<=\.)\s+(?=[A-Z])/).map((s) => normalizeSpace(s)).filter(Boolean);
  const out = [];
  const seen = new Set();
  for (let i = 0; i < sentences.length; i++) {
    const sentence = sentences[i];
    const hit = KNOWLEDGE_GAP_EN.test(sentence) || KNOWLEDGE_GAP_ZH.test(sentence);
    if (!hit) continue;
    // "…not repeated; retrieve it from project knowledge" splits at the
    // semicolon. The second sentence carries the retrieval verb but the first
    // carries the subject, so use the preceding sentence when needed.
    const retrievalOnly = /^(?:retrieve|look up|consult|search|check|请|可|需|应|从|在|查|检索|查询|如|若|如果)/i.test(sentence.trim());
    const context = retrievalOnly && i > 0 ? sentences[i - 1] + "；" + sentence : sentence;
    let focus = gapFocusFromSentence(context);
    if (!focus && i > 0) focus = gapFocusFromSentence(sentences[i - 1]);
    if (!focus) continue;
    const gap = /(?:numeric|number|value|band|range|threshold|limit|取值|数值|区间|范围|阈值|边界|多少)/i.test(context)
      ? "parameter"
      : /(?:condition|when|适用|条件|前提)/i.test(context) ? "condition" : "definition";
    const key = focus.toLowerCase() + "|" + gap;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      sentence: context.slice(0, 500),
      focus,
      gap,
      attribute: gapAttribute(focus, gap),
      explicit: true
    });
  }
  return out;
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