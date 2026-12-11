import { normalizeSpace } from "../util/text.mjs";

const BOILERPLATE = /Your final answer is delivered automatically|The parent does not receive your full transcript|Include the result and relevant evidence/i;
const CHECKPOINT = /^\[dsh-mnemon:[^\]]*\]|Bounded completed checkpoint|checkpoint event \d+/i;
const DELEGATED = /(?:你是|作为)[^。；\n]{0,60}(?:subagent|子代理|子\s*Agent)|独立工作区|delegated\s+(?:review|task)|\[dsh-mnemon:/i;
const BACKGROUND = /^(背景|上下文|context|previous|checkpoint|说明：)/i;
const GOAL = /(任务|目标|请|需要|实现|设计|修复|分析|调查|评估|制定|完成|编写|构建|验证|排查)/;
const ASK = /(返回|给出|说明|总结|交付|提供|回答|告诉我|确认|报告|列出|比较)/;
const CONSTRAINT = /(必须|不能|不要|禁止|只能|仅|不得|务必|至少|最多|预算|上限|不超过|不超|限额|成本)/;
const DELIVERABLE = /(交付|输出|返回|报告|总结|文档|文件|结果)/;

function splitSentences(text) {
  return String(text ?? "")
    .split(/(?<=[。！？!?；;])|\n+/)
    .map((s) => normalizeSpace(s))
    .filter(Boolean);
}


const FUTURE_SECTION = /(后续|下一轮|下一阶段|待执行|随后|之后|未来|实验任务|执行真实任务|任务\s*[A-Z]|待办)/i;
const ACCEPT_SECTION = /(验收|通过标准|启动条件|检查表|验收标准)/i;
const CONSTRAINT_SECTION = /(约束|限制|预算|安全|边界|禁止|不得|红线)/i;
const BACKGROUND_SECTION = /(背景|现状|已知|上下文|历史|裁决|决定|基线|前提)/i;
const DECISION_SECTION = /(启动批准|裁决|批准|结论|决定|状态|研发策略|优先级)/i;
const CURRENT_SECTION = /(本轮|当前|任务|目标|交付|执行|阶段|P\d|启动|首先|完成|修复|开发|实现|调查|缺陷)/i;
const CURRENT_GOAL = /(任务|目标|请|需要|实现|设计|修复|分析|调查|评估|制定|完成|编写|构建|验证|排查|先|首先|继续|处理|解决|检查|建立|完善|跟踪)/;
const ACCEPTANCE = /(?:接受|通过|验收|同意|批准|认可)[^。；\n]{0,20}(?:本轮|这次|本阶段|该轮|修复|方案|结果|提交|报告|门禁)?/;

function sectionizeTaskBook(text) {
  const lines = String(text ?? "").replace(/\r/g, "").split("\n");
  const sections = [];
  let current = { title: "", lines: [] };
  const push = () => {
    const body = normalizeSpace(current.lines.join(" "));
    if (current.title || body) sections.push({ title: normalizeSpace(current.title).slice(0, 120), body });
  };
  for (const line of lines) {
    const trimmed = line.trim();
    const heading = trimmed.match(/^#{1,6}\s+(.+)$/) || (trimmed.length <= 90 && /^\d+(?:\.\d+)*[.、]\s+\S/.test(trimmed) ? [null, trimmed] : null);
    if (heading) {
      push();
      current = { title: heading[1], lines: [] };
    } else {
      current.lines.push(line);
    }
  }
  push();
  return sections;
}

/**
 * Parse a long task book into sections. This is deliberately structural: it
 * separates the current task from background, decisions, constraints, acceptance
 * criteria and future tasks, so the detector never treats the whole book (or a
 * future experiment question) as the current knowledge need.
 */
export function parseTaskBook(text) {
  const sections = sectionizeTaskBook(text);
  if (sections.length < 3) return null;
  const current = [];
  const other = [];
  const future = [];
  const constraints = [];
  const acceptance = [];
  const known = [];
  for (const section of sections) {
    const title = section.title;
    const body = section.body;
    const scope = title || body.slice(0, 80);
    if (FUTURE_SECTION.test(scope)) {
      const first = splitSentences(body)[0] ?? body.slice(0, 160);
      if (first) future.push(first.slice(0, 240));
      continue;
    }
    if (ACCEPT_SECTION.test(scope)) {
      acceptance.push(...splitSentences(body).filter((item) => CONSTRAINT.test(item) || /(通过|验收|满足|启动)/.test(item)).slice(0, 8));
      continue;
    }
    if (CONSTRAINT_SECTION.test(scope)) {
      constraints.push(...splitSentences(body).filter((item) => CONSTRAINT.test(item)).slice(0, 8));
      continue;
    }
    if (DECISION_SECTION.test(scope) || BACKGROUND_SECTION.test(scope)) {
      if (body) known.push(body.slice(0, 240));
      continue;
    }
    if (CURRENT_SECTION.test(scope)) current.push(body);
    else if (body) other.push(body);
  }
  const currentText = (current.length ? current : other.slice(0, 1)).filter(Boolean).join("\n").slice(0, 4000);
  const sentences = splitSentences(currentText);
  const goal = sentences.find((item) => CURRENT_GOAL.test(item) && !CONSTRAINT.test(item) && !/[?？]$/.test(item)) ?? "";
  const ask = [...sentences].reverse().find((item) => /[?？]$/.test(item)) ?? "";
  const constraintsAll = [...new Set([...constraints, ...splitSentences(text).filter((item) => CONSTRAINT.test(item) && /(预算|上限|不得|禁止|必须|仅|至少|最多|不能|不要)/.test(item))])].slice(0, 12);
  return {
    currentText,
    goal: goal.slice(0, 400),
    ask: ask.slice(0, 400),
    constraints: constraintsAll,
    acceptance: [...new Set(acceptance)].slice(0, 8),
    known: known.slice(0, 6),
    future: [...new Set(future)].slice(0, 8),
    accepted: ACCEPTANCE.test(String(text ?? ""))
  };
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
  const taskBook = parseTaskBook(body);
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
  // A long task book has explicit sections. Use its current-task section only;
  // background, decisions, constraints, acceptance criteria and future tasks
  // must not become the current Need question.
  const useBook = Boolean(taskBook && body.length > 400 && taskBook.currentText);
  const bookGoal = useBook ? taskBook.goal : "";
  const bookAsk = useBook ? taskBook.ask : "";
  const goalText = useBook ? bookGoal : goal;
  const askText = useBook ? bookAsk : askTail;
  const constraints = useBook ? taskBook.constraints : foreground.filter((s) => CONSTRAINT.test(s)).slice(0, 4);
  const deliverable = foreground.filter((s) => DELIVERABLE.test(s)).slice(-2);
  const parts = [];
  for (const p of [goalText, askText]) {
    if (p && !parts.includes(p)) parts.push(p);
  }
  if (!parts.length && foreground.length) parts.push(foreground[0]);
  const question = useBook && !parts.length ? "" : normalizeSpace(parts.join("；")).slice(0, 600);
  return {
    goal: goalText.slice(0, 400),
    ask: askText.slice(0, 400),
    question: useBook ? (parts.length ? question : "") : (question || normalizeSpace(body).slice(0, 300)),
    constraints,
    deliverable,
    checkpoint: isCheckpointMessage(text),
    delegated: isDelegatedMessage(text),
    knowledgeGaps: extractKnowledgeGaps(useBook ? taskBook.currentText : text),
    taskBook,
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

// A knowledge-gap focus must be a technical subject, not an instruction
// fragment, a task title or a whole sentence ("这是本轮…的必要条件").
const NON_TECHNICAL_FOCUS = /(本轮|这次|该轮|这是|上述|前述|当前|必要|条件|要求|任务|工作|阶段|流程|方案|结果|报告|提交|验收|预算|安全|边界|约束|指令|说明)/;
export function isTechnicalGapFocus(focus) {
  return technicalGapFocus(focus);
}

function technicalGapFocus(focus) {
  const value = normalizeSpace(focus ?? "");
  if (!value || value.length > 36) return false;
  if (NON_TECHNICAL_FOCUS.test(value)) return false;
  if (/[。；;，,：:]/.test(value)) return false;
  if (/^(使用|请|必须|需要|保持|不得|禁止|可以|如果|若|当|本轮|这是|该)/.test(value)) return false;
  return /[A-Za-z]/.test(value) || /[\u4e00-\u9fff]{2,20}$/.test(value);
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
    // "可查询的知识库" is a capability statement, not an omitted fact.
    if (/可(?:查询|检索|访问)|能够(?:查询|检索|访问)|支持(?:查询|检索|访问)/.test(sentence)
      && !/(未|没有|缺少|缺失|不再|不)/.test(sentence)) continue;
    // "…not repeated; retrieve it from project knowledge" splits at the
    // semicolon. The second sentence carries the retrieval verb but the first
    // carries the subject, so use the preceding sentence when needed.
    const retrievalOnly = /^(?:retrieve|look up|consult|search|check|请|可|需|应|从|在|查|检索|查询|如|若|如果)/i.test(sentence.trim());
    const context = retrievalOnly && i > 0 ? sentences[i - 1] + "；" + sentence : sentence;
    let focus = gapFocusFromSentence(context);
    if (!technicalGapFocus(focus)) continue;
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