import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { normalizeConfig } from "../core/config/schema.mjs";
import { NeedDetector } from "../core/need/detector.mjs";
import { extractQuestionEntities } from "../core/facts/parser.mjs";
import { extractTaskFrame, isCheckpointMessage, isDelegatedMessage, toolQuestion } from "../core/need/task-frame.mjs";
import { isInvestigativeTask, novelEntities, successBindings, successDisclosure } from "../core/need/signals.mjs";
import { looksLikeFailure } from "../core/util/text.mjs";
import { pickErrorFocusEntities } from "../core/need/subject.mjs";

const root = resolve(import.meta.dirname, "..");
const casesPath = process.env.EVAL_COGNITIVE_NEED_CASES ?? resolve(root, "eval", "cognitive-need-cases.json");
const mode = process.env.EVAL_COGNITIVE_NEED_MODE ?? "off";
const outPath = process.env.EVAL_COGNITIVE_NEED_RESULT ?? resolve(root, "eval", "results", `cognitive-need-${mode}.json`);
const manifest = JSON.parse(readFileSync(casesPath, "utf8"));
const { cases } = manifest;

const config = normalizeConfig({ mode: "shadow", scope: { project: "openviking" } });
config.scope.scopeUri = "viking://user/admin/memories/topics/openviking/";
config.decision.enabled = false;
config.need.successfulToolObservation = mode;
const detector = new NeedDetector({ config, logger: null });

function identifierLike(entity) {
  const s = String(entity ?? "");
  return s.length >= 2 && (/[0-9]/.test(s) || /[\/._-]/.test(s) || /[A-Z].*[A-Z]/.test(s) || /[\u4e00-\u9fff]/.test(s));
}

function makeState() {
  return {
    needs: new Map(), facts: new Map(), injections: new Map(), entities: new Set(),
    taskFrame: null, taskSummary: "", turnNewNeeds: 0, step: 1, turn: 0, epoch: 0,
    decisionFrame: null, observations: [], provisionalMeta: new Map(),
    nextId(prefix) { return prefix + "-cn-" + (++this._seq); }, _seq: 0
  };
}

function runStep(c, step, state, index) {
  const text = step.text;
  if (step.type === "user-message") {
    if (isCheckpointMessage(text) || isDelegatedMessage(text)) return { suppressed: true, drafts: [], admitted: [] };
    const frame = extractTaskFrame(text);
    state.taskFrame = frame;
    state.taskSummary = frame.question;
    state.turn += 1;
    state.step += 1;
    for (const e of extractQuestionEntities(frame.question || text)) state.entities.add(e);
    const stimulus = {
      type: "user-message", text, entities: extractQuestionEntities(frame.question || text),
      question: frame.question, taskFrame: frame, confidence: 0.7
    };
    const drafts = detector.detect(stimulus, state);
    const admitted = detector.detectAndAdmit(stimulus, state);
    return { suppressed: false, drafts, admitted };
  }
  state.step += 1;
  if (step.knownFact) {
    state.injections.set("cn-injection", { needId: "seed", facts: [{ statement: step.knownFact, id: "seed" }] });
  }
  const isError = Boolean(step.isError) || looksLikeFailure(text);
  const errorEntities = pickErrorFocusEntities(text.slice(0, 800)).filter(identifierLike);
  const known = new Set(state.entities);
  const newEntities = novelEntities({ text: text.slice(0, 1200), known, max: 2 })
    .filter(identifierLike)
    .filter((e) => !/\.(mjs|js|cjs|ts|py|json|jsonl|md|txt|ya?ml|ps1|sh|log|csv|html)$/i.test(e));
  const frame = state.taskFrame;
  const investigative = isInvestigativeTask(frame?.question ?? state.taskSummary);
  const delegatedTask = Boolean(frame?.delegated) || isDelegatedMessage(frame?.question ?? "");
  const bindings = !isError && !step.repeated && investigative && !delegatedTask
    ? successBindings({ text, entities: [...(state.entities ?? []), ...newEntities] })
    : [];
  const successNovelty = !isError && !step.repeated && investigative && !delegatedTask && newEntities.length > 0;
  const disclosure = !isError && !step.repeated && investigative && !delegatedTask
    ? successDisclosure({ text, entities: [...(state.entities ?? []), ...newEntities] })
    : null;
  const successBinding = bindings.length > 0 || Boolean(disclosure);
  const focusEntities = isError ? (errorEntities.length ? errorEntities : [...state.entities]) : (newEntities.length ? newEntities : errorEntities);
  const stimulus = {
    type: "tool-result", text: text.slice(0, 1200), tool: step.tool,
    isError, empty: !String(text).trim(), repeated: Boolean(step.repeated),
    entities: [...new Set(focusEntities)].slice(0, 8), newEntities,
    conflictsWithInjected: step.conflictsWithInjected ? [{ factId: "seed", reason: "value_conflict" }] : null,
    successNovelty, successBinding, bindings, disclosure, investigative,
    question: toolQuestion({ taskSummary: frame?.question ?? state.taskSummary, tool: step.tool, args: "", detail: text.slice(0, 200), outcome: isError ? "error" : "success" }),
    confidence: isError ? 0.75 : 0.45
  };
  const drafts = detector.detect(stimulus, state);
  const admitted = detector.detectAndAdmit(stimulus, state);
  return { suppressed: false, drafts, admitted, investigative, successNovelty, successBinding, bindings, disclosure, newEntities };
}

const rows = [];
for (const c of cases) {
  const state = makeState();
  const steps = c.steps.map((s, i) => {
    const r = runStep(c, s, state, i);
    return {
      index: i, type: s.type, drafts: r.drafts.length, admitted: r.admitted.length,
      needs: r.admitted.map((x) => ({ kind: x.kind, gap: x.gap?.type, focus: x.structure?.focus ?? null, rule: x.ruleId, blocking: x.blocking })),
      newEntities: r.newEntities ?? null, bindings: r.bindings ?? null, disclosure: r.disclosure ?? null, investigative: r.investigative ?? null, successNovelty: r.successNovelty ?? null, successBinding: r.successBinding ?? null
    };
  });
  const decisions = c.points.map((e) => {
    const s = steps[e.index];
    return { index: e.index, expected: e, got: s, correct: s.admitted > 0 === Boolean(e.admit) };
  });
  rows.push({ id: c.id, class: c.class, provenance: c.provenance, note: c.note, steps, decisions, correct: decisions.every((d) => d.correct) });
}

const points = rows.flatMap((r) => r.decisions.map((d) => ({ ...d, id: r.id, class: r.class })));
const tp = points.filter((p) => p.expected.admit && p.got.admitted > 0).length;
const fn = points.filter((p) => p.expected.admit && p.got.admitted === 0).length;
const fp = points.filter((p) => !p.expected.admit && p.got.admitted > 0).length;
const tn = points.filter((p) => !p.expected.admit && p.got.admitted === 0).length;
const detectionRecall = points.filter((p) => p.expected.admit).length
  ? points.filter((p) => p.expected.admit && p.got.drafts > 0).length / points.filter((p) => p.expected.admit).length : null;
const byClass = {};
for (const r of rows) {
  const b = byClass[r.class] ??= { cases: 0, correct: 0, admitted: 0, expected: 0, duplicateSuppressed: 0 };
  b.cases += 1; b.correct += r.correct ? 1 : 0;
  for (const d of r.decisions) { b.expected += d.expected.admit ? 1 : 0; b.admitted += d.got.admitted > 0 ? 1 : 0; if (d.expected.duplicateSuppressed && d.got.drafts > 0 && d.got.admitted === 0) b.duplicateSuppressed += 1; }
}
const duplicates = rows.filter((r) => r.class === "existing_candidates_duplicate");
const report = {
  schemaVersion: 2, kind: "cognitive-need-benchmark-result-v2", generatedAt: new Date().toISOString(),
  mode, cases: cases.length, points: points.length, rubric: manifest.rubric, labelSource: manifest.labelSource,
  note: "Independent 64-case / 72-point decision set. Labels are assistant-curated (not human). Detection and admission are reported separately; candidate retrieval is not exercised here.",
  decision: { tp, fp, tn, fn, precision: tp + fp ? tp / (tp + fp) : null, recall: tp + fn ? tp / (tp + fn) : null, accuracy: (tp + tn) / points.length, detectionRecall },
  duplicate: { cases: duplicates.length, firstAdmitted: duplicates.filter((r) => r.steps[1]?.admitted > 0).length, secondSuppressed: duplicates.filter((r) => r.steps[2]?.drafts > 0 && r.steps[2]?.admitted === 0).length },
  byClass,
  failures: { falsePositives: points.filter((p) => !p.expected.admit && p.got.admitted > 0).map((p) => ({ id: p.id, class: p.class, needs: p.got.needs, drafts: p.got.drafts })), falseNegatives: points.filter((p) => p.expected.admit && p.got.admitted === 0).map((p) => ({ id: p.id, class: p.class, drafts: p.got.drafts, newEntities: p.got.newEntities, investigative: p.got.investigative, successNovelty: p.got.successNovelty })) },
  rows
};
mkdirSync(resolve(outPath, ".."), { recursive: true });
writeFileSync(outPath, JSON.stringify(report, null, 2) + "\n");
const fmt = (x) => x == null ? "n/a" : x.toFixed(4);
const md = [
  "# Cognitive Need benchmark (" + mode + ")", "",
  "- Cases " + report.cases + ", points " + report.points + "; labelSource=" + report.labelSource + "; rubric=" + report.rubric + ".",
  "- Admission: precision " + fmt(report.decision.precision) + ", recall " + fmt(report.decision.recall) + ", accuracy " + fmt(report.decision.accuracy) + "; detection recall " + fmt(report.decision.detectionRecall) + ".",
  "- Duplicate failures: first admitted " + report.duplicate.firstAdmitted + "/" + report.duplicate.cases + ", second suppressed " + report.duplicate.secondSuppressed + "/" + report.duplicate.cases + ".",
  "", "| Class | cases | correct | expected | admitted | dup suppressed |", "|---|---:|---:|---:|---:|---:|",
  ...Object.entries(byClass).map(([k, v]) => "| " + k + " | " + v.cases + " | " + v.correct + " | " + v.expected + " | " + v.admitted + " | " + v.duplicateSuppressed + " |"),
  "", "Detection/admission are not retrieval: no backend was queried."
];
writeFileSync(outPath.replace(/\.json$/, ".md"), md.join("\n") + "\n");
console.log(JSON.stringify({ mode, decision: report.decision, duplicate: report.duplicate, byClass, fp: report.failures.falsePositives.map((f) => f.id + ":" + f.class), fn: report.failures.falseNegatives.map((f) => f.id + ":" + f.class) }, null, 2));
