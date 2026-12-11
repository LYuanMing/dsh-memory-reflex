import { normalizeSpace } from "../util/text.mjs";

// What the user is actually deciding. These are speech-act patterns, not
// product names: the same classifier must work for a chip, a protocol, a
// project decision or an experiment result.
const CONFLICT = /(冲突|矛盾|不一致|对不上|不符|相反|两种(?:结论|结果)|实验(?:结果)?(?:冲突|矛盾))/;
const DECISION = /(决策|选型|为什么(?:选择|采用|决定|放弃|改成|换成)|为何(?:选择|采用|决定|放弃)|架构决定|设计决定|历史决定|当初)/;
const OPTION = /(方案|路线|选哪个|哪种方案|取舍|哪个更|如何选择|怎么选)/;
const CAPABILITY = /(能否|是否(?:能够|可以|支持|具备|实现|承受|满足|适合)|能不能|可否|可行性|是否可行|支持不支持|能力)/;
const MECHANISM = /(机制|原理|如何工作|怎么工作|工作方式|内部结构|如何实现|实现方式)/;
const PERFORMANCE = /(瓶颈|性能|延迟|时延|抖动|吞吐|丢包|带宽|速率|耗时)/;
const JUDGMENT = /(判断|评估|分析|确定|明确|结论)/;

const ATTRIBUTE_TO_GAP = Object.freeze({
  capability: "condition",
  mechanism: "definition",
  performance: "parameter",
  decision_rationale: "condition",
  evidence_conflict: "counterexample",
  option: "condition"
});

function clean(value) {
  return normalizeSpace(String(value ?? ""));
}

function firstSentence(text) {
  return clean(text).split(/[。；;\n]/)[0] ?? "";
}

/**
 * Extract the object the task asks the agent to decide, e.g.
 * "结合…，判断 Hi2821 是否能够支持 TSCH 所需的精准定时收发，并明确…"
 * becomes "Hi2821 是否能够支持 TSCH 所需的精准定时收发".
 * Never returns the whole prompt: an empty result is honest.
 */
export function extractDecisionObject(text, frame = null) {
  const body = clean(text);
  if (!body) return null;
  const afterJudge = body.match(/(?:判断|评估|分析|确定|明确)(?:一下)?\s*[：:，,]?\s*([^，。；;\n]{4,140})/);
  let object = afterJudge?.[1] ?? "";
  if (!object) {
    const question = firstSentence(frame?.question ?? "");
    if (question && question.length <= 140) object = question;
  }
  object = object
    .replace(/并(?:明确|说明|给出|列出|总结|回答).*$/, "")
    .replace(/[，,。；;：:\s]+$/, "")
    .trim();
  if (!object || object.length < 4) return null;
  return object.slice(0, 140);
}

/**
 * Classify a task-level question. Returns askKind=null when no honest
 * judgement object can be formed; callers must then avoid inventing a
 * definition Need.
 */
export function classifyTaskAsk(text, frame = null) {
  const body = clean(text);
  const decisionObject = extractDecisionObject(body, frame);
  const probe = decisionObject ?? clean(frame?.question ?? body);
  const askKind = CONFLICT.test(probe) ? "evidence_conflict"
    : DECISION.test(probe) ? "decision_rationale"
      : OPTION.test(probe) ? "option"
        : CAPABILITY.test(probe) ? "capability"
          : MECHANISM.test(probe) ? "mechanism"
            : PERFORMANCE.test(probe) ? "performance"
              : null;
  const gap = askKind ? ATTRIBUTE_TO_GAP[askKind] : null;
  let question = null;
  if (decisionObject) {
    question = decisionObject.replace(/^(?:请问|请|判断|评估|分析)\s*/, "").trim();
    if (!/[?？]$/.test(question)) question += "？";
  }
  return { askKind, gap, decisionObject, question, explicit: Boolean(askKind) };
}

/** A short, non-duplicated feasibility question for predictive Needs. */
export function feasibilityQuestion(focus, decisionObject) {
  const f = clean(focus);
  let d = clean(decisionObject).replace(/[?？]+$/, "");
  if (!d) return f ? `${f} 在什么条件下可以满足任务目标？` : null;
  // "Hi2821 是否能够支持 X" -> "在什么条件下 Hi2821 能够支持 X？"
  d = d.replace(/是否能够/g, "能够").replace(/是否支持/g, "支持").replace(/能否/g, "能");
  if (!/在什么条件下/.test(d)) d = `在什么条件下 ${d}`;
  return d.replace(/\s+/g, " ").replace(/[?？]+$/, "") + "？";
}

const PRONOUN = /^(?:它|他|她|其|该|这个|那个|这|那|此|上述|前述)$/;

export function isPronounFocus(value) {
  return PRONOUN.test(clean(value));
}

/** Prefer an explicit entity over a pronoun or an empty focus. */
export function explicitFocus(entities = [], fallback = null) {
  const list = (entities ?? []).map(clean).filter(Boolean);
  const hit = list.find((item) => !isPronounFocus(item) && item.length >= 2);
  return hit ?? (fallback && !isPronounFocus(fallback) ? clean(fallback) : null) ?? null;
}

/**
 * Decompose a task-level judgement into bounded sub-propositions. A capability
 * judgement is not one definition: it needs limits, parameters and
 * counter-evidence, and each can be covered by a different fact. The parent is
 * a bookkeeping Need (structure.compound=true); selection only sees the
 * sub-propositions.
 */
export function deriveSubPropositions({ askKind, decisionObject, focus } = {}) {
  const f = clean(focus);
  let object = clean(decisionObject).replace(/[?？]+$/, "");
  if (!f || !object) return [];
  // A leading pronoun has no reliable referent in a predictive question.
  if (/^它/.test(object)) object = f + object.slice(1);
  const core = object.toLowerCase().startsWith(f.toLowerCase())
    ? object.slice(f.length).replace(/^[\s，,：:]*/, "")
    : object;
  const target = core || object;
  const subs = [];
  const add = (role, gap, question) => subs.push({ role, gap, question });
  if (askKind === "capability" || askKind === "option") {
    add("limits", "condition", `${f} 实现「${target}」有哪些限制或能力边界？`);
    add("parameters", "parameter", `${f} 实现「${target}」需要哪些参数、阈值和时序约束？`);
    add("counter", "counterexample", `有哪些证据表明 ${f} 不能实现「${target}」？`);
  } else if (askKind === "mechanism") {
    add("mechanism", "definition", `${f} 实现「${target}」的机制和分工是什么？`);
    add("parameters", "parameter", `${f} 实现「${target}」涉及哪些参数和时序约束？`);
    add("limits", "condition", `${f} 实现「${target}」有哪些限制或边界？`);
  } else if (askKind === "performance") {
    add("bottleneck", "condition", `${f} 在「${target}」上的性能瓶颈和边界是什么？`);
    add("parameters", "parameter", `${f} 在「${target}」上的关键参数和指标是什么？`);
    add("counter", "counterexample", `有哪些证据表明 ${f} 在「${target}」上不成立或已被否证？`);
  } else if (askKind === "decision_rationale") {
    add("rationale", "condition", `${f} 为什么在「${target}」上做此决定？有哪些条件和依据？`);
    add("counter", "counterexample", `有哪些证据与 ${f} 在「${target}」上的决定冲突或被撤回？`);
  } else if (askKind === "evidence_conflict") {
    add("conflict", "counterexample", `哪些证据与「${target}」冲突、被撤回或无法复现？`);
    add("conditions", "condition", `「${target}」在什么条件下成立或不成立？`);
  }
  return subs;
}

/** A concise task question that never embeds the full user prompt. */
export function taskQuestion(frame, intent) {
  if (intent?.question) return intent.question;
  const question = clean(frame?.question ?? "");
  if (question && question.length <= 140) return question;
  const goal = clean(frame?.goal ?? "");
  if (goal && goal.length <= 140) return goal;
  return "";
}
