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

/** A concise task question that never embeds the full user prompt. */
export function taskQuestion(frame, intent) {
  if (intent?.question) return intent.question;
  const question = clean(frame?.question ?? "");
  if (question && question.length <= 140) return question;
  const goal = clean(frame?.goal ?? "");
  if (goal && goal.length <= 140) return goal;
  return "";
}
