import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { normalizeConfig } from "../core/config/schema.mjs";
import { NeedDetector } from "../core/need/detector.mjs";
import { extractQuestionEntities } from "../core/facts/parser.mjs";
import { extractTaskFrame, isCheckpointMessage, isDelegatedMessage, toolQuestion } from "../core/need/task-frame.mjs";
import { isInvestigativeTask, novelEntities } from "../core/need/signals.mjs";
import { looksLikeFailure } from "../core/util/text.mjs";
import { pickErrorFocusEntities } from "../core/need/subject.mjs";

function identifierLike(entity) {
  const s = String(entity ?? "");
  return s.length >= 2 && (/[0-9]/.test(s) || /[\/._-]/.test(s) || /[A-Z].*[A-Z]/.test(s) || /[\u4e00-\u9fff]/.test(s));
}

const root = resolve(import.meta.dirname, "..");
const casesPath = process.env.EVAL_NEED_CASES ?? resolve(root, "eval", "need-cases.json");
const outPath = process.env.EVAL_NEED_RESULT ?? resolve(root, "eval", "results", "need-benchmark.json");
const { manifest, cases } = JSON.parse(readFileSync(casesPath, "utf8"));

const config = normalizeConfig({ mode: "shadow", scope: { project: "openviking" } });
config.scope.scopeUri = "viking://user/admin/memories/topics/openviking/";
config.decision.enabled = false;
const detector = new NeedDetector({ config, logger: null });

function makeState(c) {
  const state = {
    needs: new Map(), facts: new Map(), injections: new Map(), entities: new Set(),
    taskFrame: c.taskFrame ?? null, taskSummary: c.taskFrame?.question ?? "",
    turnNewNeeds: 0, step: c.step ?? 1, turn: c.turn ?? 0, epoch: 0,
    decisionFrame: null, observations: [], provisionalMeta: new Map(),
    nextId(prefix) { return prefix + "-bench-" + (++this._seq); }, _seq: 0
  };
  for (const e of extractQuestionEntities(state.taskFrame?.question ?? "")) state.entities.add(e);
  return state;
}

function runCase(c) {
  const state = makeState(c);
  const text = c.stimulus.text;
  if (c.stimulus.type === "user-message") {
    if (isCheckpointMessage(text) || isDelegatedMessage(text)) {
      return { suppressed: true, needs: [], drafts: [] };
    }
    const frame = extractTaskFrame(text);
    state.taskFrame = frame;
    state.taskSummary = frame.question;
    for (const e of extractQuestionEntities(frame.question)) state.entities.add(e);
    const stimulus = {
      type: "user-message", text, entities: extractQuestionEntities(frame.question || text),
      question: frame.question, taskFrame: frame, confidence: 0.7
    };
    const drafts = detector.detect(stimulus, state);
    const admitted = detector.detectAndAdmit(stimulus, state);
    return { suppressed: false, needs: admitted, drafts };
  }
  const frame = state.taskFrame;
  const isError = Boolean(c.stimulus.isError) || looksLikeFailure(text);
  const errorEntities = pickErrorFocusEntities(text.slice(0, 800)).filter(identifierLike);
  const known = new Set(state.entities);
  const newEntities = novelEntities({ text: text.slice(0, 1200), known, max: 2 })
    .filter(identifierLike)
    .filter((e) => !/\.(mjs|js|cjs|ts|py|json|jsonl|md|txt|ya?ml|ps1|sh|log|csv|html)$/i.test(e));
  const investigative = isInvestigativeTask(frame?.question ?? "");
  const delegatedTask = Boolean(frame?.delegated) || isDelegatedMessage(frame?.question ?? "");
  const successNovelty = !isError && !c.stimulus.repeated && investigative && !delegatedTask && newEntities.length > 0;
  const focusEntities = isError ? (errorEntities.length ? errorEntities : [...state.entities]) : (newEntities.length ? newEntities : errorEntities);
  const stimulus = {
    type: "tool-result", text: text.slice(0, 1200), tool: c.stimulus.tool,
    isError, empty: Boolean(c.stimulus.empty), repeated: Boolean(c.stimulus.repeated),
    entities: [...new Set(focusEntities)].slice(0, 8), newEntities,
    conflictsWithInjected: null, successNovelty, investigative,
    question: toolQuestion({
      taskSummary: frame?.question ?? "",
      tool: c.stimulus.tool, args: "", detail: text.slice(0, 200),
      outcome: isError ? "error" : "success"
    }),
    confidence: isError ? 0.75 : 0.45
  };
  const drafts = detector.detect(stimulus, state);
  const admitted = detector.detectAndAdmit(stimulus, state);
  return { suppressed: false, needs: admitted, drafts };
}

const rows = cases.map((c) => {
  const r = runCase(c);
  const gotAdmit = r.needs.length > 0;
  const expectedAdmit = c.expected.admit;
  const first = r.needs[0] ?? null;
  return {
    id: c.id, class: c.class, provenance: c.provenance, expected: c.expected,
    got: { admit: gotAdmit, count: r.needs.length, suppressed: r.suppressed, needs: r.needs.map((n) => ({ kind: n.kind, gap: n.gap?.type, focus: n.structure?.focus ?? null, rule: n.ruleId, blocking: n.blocking })), drafts: r.drafts.length },
    decisionCorrect: gotAdmit === expectedAdmit,
    kindCorrect: expectedAdmit && first ? first.kind === c.expected.kind : null,
    gapCorrect: expectedAdmit && first ? first.gap?.type === c.expected.gap : null
  };
});

const tp = rows.filter((r) => r.expected.admit && r.got.admit).length;
const fn = rows.filter((r) => r.expected.admit && !r.got.admit).length;
const fp = rows.filter((r) => !r.expected.admit && r.got.admit).length;
const tn = rows.filter((r) => !r.expected.admit && !r.got.admit).length;
const precision = tp + fp ? tp / (tp + fp) : null;
const recall = tp + fn ? tp / (tp + fn) : null;
const f1 = precision != null && recall != null && precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : null;
const positives = rows.filter((r) => r.expected.admit);
const byClass = {};
for (const r of rows) {
  const b = byClass[r.class] ??= { total: 0, correct: 0, admitted: 0, expectedAdmit: 0 };
  b.total++; b.correct += r.decisionCorrect ? 1 : 0; b.admitted += r.got.admit ? 1 : 0; b.expectedAdmit += r.expected.admit ? 1 : 0;
}
const report = {
  schemaVersion: 1,
  kind: "need-detection-benchmark-result-v1",
  generatedAt: new Date().toISOString(),
  cases: cases.length,
  rubric: manifest.rubric,
  labelSource: manifest.labelSource,
  note: "Mechanism benchmark: 100 decision points (50 need / 50 no-need). Labels are assistant-curated; 30 real excerpts + 70 scenarios. Not a real-workload prevalence estimate and not Task Success.",
  decision: { tp, fp, tn, fn, precision, recall, f1, accuracy: rows.filter((r) => r.decisionCorrect).length / rows.length, specificity: tn + fp ? tn / (tn + fp) : null },
  positives: {
    kindAccuracy: positives.filter((r) => r.kindCorrect).length / positives.length,
    gapAccuracy: positives.filter((r) => r.gapCorrect).length / positives.length,
    overGeneration: positives.filter((r) => r.got.count > 1).length,
    suppressed: positives.filter((r) => r.got.suppressed).length
  },
  byClass,
  failures: { falsePositives: rows.filter((r) => !r.expected.admit && r.got.admit).map((r) => ({ id: r.id, class: r.class, needs: r.got.needs })), falseNegatives: rows.filter((r) => r.expected.admit && !r.got.admit).map((r) => ({ id: r.id, class: r.class, drafts: r.got.drafts })) },
  rows
};
mkdirSync(resolve(outPath, ".."), { recursive: true });
writeFileSync(outPath, JSON.stringify(report, null, 2) + "\n");
const md = [
  "# E1 Need Detection benchmark",
  "",
  "- Cases: " + report.cases + " (50 expected need / 50 expected no-need); " + manifest.counts.real + " real excerpts, " + manifest.counts.scenario + " scenarios; labelSource=" + report.labelSource + ".",
  "- Decision: precision " + fmt(precision) + ", recall " + fmt(recall) + ", F1 " + fmt(f1) + ", accuracy " + fmt(report.decision.accuracy) + ", specificity " + fmt(report.decision.specificity) + ".",
  "- Positives: kind accuracy " + fmt(report.positives.kindAccuracy) + ", gap accuracy " + fmt(report.positives.gapAccuracy) + ", over-generation " + report.positives.overGeneration + "/50.",
  "",
  "| Class | n | expected admit | admitted | correct |",
  "|---|---:|---:|---:|---:|",
  ...Object.entries(byClass).map(([k, v]) => "| " + k + " | " + v.total + " | " + v.expectedAdmit + " | " + v.admitted + " | " + v.correct + " |"),
  "",
  "Not a real-workload prevalence estimate; not Task Success."
];
writeFileSync(outPath.replace(/\.json$/, ".md"), md.join("\n") + "\n");
function fmt(x) { return x == null ? "n/a" : x.toFixed(4); }
console.log(JSON.stringify({ decision: report.decision, positives: report.positives, byClass, falsePositives: report.failures.falsePositives.map((f) => f.id + ":" + f.class), falseNegatives: report.failures.falseNegatives.map((f) => f.id + ":" + f.class) }, null, 2));
