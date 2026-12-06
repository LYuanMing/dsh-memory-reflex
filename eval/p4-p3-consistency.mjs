import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { normalizeConfig } from "../core/config/schema.mjs";
import { NeedDetector } from "../core/need/detector.mjs";
import { select } from "../core/select/pipeline.mjs";
import { FactGraph } from "../core/graph/index.mjs";
import { extractEntities } from "../core/facts/parser.mjs";

const root = resolve(import.meta.dirname, "..");
const casesPath = resolve(root, "docs/P4_SEMANTIC_CASES.json");
const realPath = resolve(root, "docs/P4_SEMANTIC_REAL_CASES.json");
const suffPath = resolve(root, "docs/P4_TRIGGER_SUFFICIENCY_RESULT.json");
const resultPath = resolve(root, "docs/P4_SEMANTIC_LIVE_RESULT.json");
const outPath = resolve(root, "docs/P4_P3_CONSISTENCY.json");
const dev = JSON.parse(readFileSync(casesPath, "utf8")).cases;
const real = JSON.parse(readFileSync(realPath, "utf8")).cases;
const cases = [...dev.map((c) => ({ ...c, cohort: "development" })), ...real.map((c) => ({ ...c, cohort: "real_history" }))];
const suff = JSON.parse(readFileSync(suffPath, "utf8"));
const suffById = new Map(suff.cases.map((c) => [c.id, c]));
const corrected = JSON.parse(readFileSync(resultPath, "utf8"));

const cfg = normalizeConfig({ mode: "shadow", scope: { project: "p4-consistency" }, decision: { enabled: false } });
const fact = (candidate) => ({
  ...candidate,
  revision: "p4-r1",
  native: true,
  conditions: candidate.conditions ?? [],
  exceptions: candidate.exceptions ?? [],
  answersGap: [],
  entities: extractEntities(candidate.statement),
  relations: [],
  requires: [],
  scopeUri: "viking://user/admin/memories/topics/test-project/",
  docRevision: "p4-doc-1",
  fetchedAt: 0
});
const sha256 = (v) => createHash("sha256").update(v).digest("hex");

function runP3(cse) {
  const state = {
    needs: new Map(), facts: new Map(), injections: new Map(), step: 1, epoch: 0,
    turnNewNeeds: 0, nextId: (prefix) => prefix + "-1", decisionFrame: null,
    taskSummary: cse.taskContext, entities: new Set()
  };
  const detector = new NeedDetector({ config: cfg, logger: () => {} });
  const admitted = detector.detectAndAdmit({
    type: "user-message", text: cse.taskContext,
    entities: extractEntities(cse.taskContext), question: cse.taskContext, confidence: 0.8
  }, state);
  const facts = cse.candidates.map(fact);
  for (const f of facts) state.facts.set(f.id, f);
  const graph = new FactGraph({});
  for (const f of facts) graph.addFact(f);
  const candidates = new Map(admitted.map((need) => [need.id, facts]));
  const decision = select({
    needs: admitted,
    candidatesFor: (id) => candidates.get(id) ?? [],
    graph,
    runtimeFacts: { now: Date.now() },
    config: cfg
  });
  return {
    needs: admitted.map((need) => ({ id: need.id, ruleId: need.ruleId, gap: need.gap?.type ?? null, focus: need.structure?.focus ?? null, question: need.question })),
    decision: decision.decision,
    groups: decision.groups.map((group) => ({ need: group.need, facts: group.facts.map((f) => f.id) })),
    abstained: decision.abstained
  };
}

const rows = cases.map((cse) => {
  const p3 = runP3(cse);
  const cro = corrected.cases.find((c) => c.id === cse.id);
  const s = suffById.get(cse.id);
  const l1Need = cro.l1.need;
  const p3Need = p3.needs.length > 0;
  let needAlignment;
  if (p3Need && l1Need === "yes") needAlignment = "agree_positive";
  else if (!p3Need && l1Need === "no") needAlignment = "agree_negative";
  else if (!p3Need && l1Need === "yes") needAlignment = "adapter_only_need";
  else if (p3Need && l1Need === "no") needAlignment = "p3_only_need";
  else needAlignment = "unknown_vs_" + (p3Need ? "positive" : "negative");
  const reachedSelection = p3Need;
  const injected = p3.groups.length > 0;
  let rootCause;
  if (!p3Need) rootCause = "no_admitted_need";
  else if (injected) rootCause = "reached_injection";
  else rootCause = p3.abstained.map((a) => a.reason).join(",") || "unknown";
  return {
    id: cse.id,
    cohort: cse.cohort,
    l1Need,
    l1Action: cro.l1.action,
    l1Errors: cro.l1Errors,
    finalErrors: cro.l2PolicyErrors,
    p3Needs: p3.needs,
    p3NeedCount: p3.needs.length,
    p3Decision: p3.decision,
    p3Groups: p3.groups,
    p3Abstained: p3.abstained,
    needAlignment,
    reachedSelection,
    injected,
    rootCause,
    sufficiencyTrigger: s.sufficiency.trigger,
    sufficiencyStatus: s.sufficiency.status,
    sufficiencyReasons: s.sufficiency.reasons,
    sufficiencyActionable: Boolean(s.sufficiency.trigger && p3Need)
  };
});

const count = (pred) => rows.filter(pred).length;
const byNeed = (positive) => rows.filter((r) => (r.p3NeedCount > 0) === positive);
const summary = {
  cases: rows.length,
  p3NeedPositive: count((r) => r.p3NeedCount > 0),
  p3NeedZero: count((r) => r.p3NeedCount === 0),
  needAlignment: {
    agreePositive: count((r) => r.needAlignment === "agree_positive"),
    agreeNegative: count((r) => r.needAlignment === "agree_negative"),
    adapterOnly: count((r) => r.needAlignment === "adapter_only_need"),
    p3Only: count((r) => r.needAlignment === "p3_only_need"),
    unknown: count((r) => r.needAlignment.startsWith("unknown"))
  },
  reachedSelection: count((r) => r.reachedSelection),
  injected: count((r) => r.injected),
  abstainedBeforeSemanticStage: count((r) => r.reachedSelection && !r.injected),
  l1ErrorCases: {
    all: count((r) => r.l1Errors.length > 0),
    p3Positive: byNeed(true).filter((r) => r.l1Errors.length > 0).length,
    p3Zero: byNeed(false).filter((r) => r.l1Errors.length > 0).length
  },
  finalErrorCases: {
    all: count((r) => r.finalErrors.length > 0),
    p3Positive: byNeed(true).filter((r) => r.finalErrors.length > 0).length,
    p3Zero: byNeed(false).filter((r) => r.finalErrors.length > 0).length
  },
  sufficiency: {
    triggered: count((r) => r.sufficiencyTrigger),
    actionable: count((r) => r.sufficiencyActionable),
    adapterOnly: count((r) => r.sufficiencyTrigger && !r.reachedSelection)
  }
};
const out = {
  schemaVersion: 1,
  kind: "p4-p3-consistency",
  generatedAt: new Date().toISOString(),
  modelCalls: 0,
  question: "Does the offline L1 replay adapter reproduce the Need and selection state of the real in-process P3 path on the same 30 cases?",
  method: {
    actualPath: "NeedDetector.detectAndAdmit -> select() from core/select/pipeline.mjs; decision.enabled=false to isolate the semantic path",
    adapterPath: "eval/p4-semantic-run.mjs l1() lexical heuristics, replayed from docs/P4_SEMANTIC_LIVE_RESULT.json",
    fixture: "Candidates are annotated with answersGap=[] because the frozen cases do not carry the original Need-gap metadata.",
    scope: "Detection and pre-selection consistency only. No real model call, no runtime DecisionFrame, no production write."
  },
  summary,
  rows,
  findings: {
    actionableSufficiency: rows.filter((r) => r.sufficiencyActionable).map((r) => ({ id: r.id, reasons: r.sufficiencyReasons, p3Rule: r.p3Needs.map((n) => n.ruleId) })),
    adapterOnlySufficiency: rows.filter((r) => r.sufficiencyTrigger && !r.reachedSelection).map((r) => ({ id: r.id, reasons: r.sufficiencyReasons })),
    divergences: rows.filter((r) => r.needAlignment !== "agree_positive" && r.needAlignment !== "agree_negative").map((r) => ({
      id: r.id, alignment: r.needAlignment, l1Need: r.l1Need, p3NeedCount: r.p3NeedCount, rootCause: r.rootCause
    })),
    interpretation: [
      "All admitted needs abstain before the semantic stage because the replay fixture leaves answersGap empty; select rejects them as gap_not_covered. This is a fixture-annotation limitation, not evidence that production selection fails.",
      "Cases whose sufficiency trigger occurs where P3 admits no Need are adapter-only: in the real path there is no per-Need judgement to assess, so the trigger is not actionable and must not be counted as a production benefit.",
      "The replay adapter is not the in-process L1. Where it disagrees on Need presence, the real P3 NeedDetector result is authoritative."
    ]
  },
  sourceHashes: {
    cases: sha256(readFileSync(casesPath)),
    realCases: sha256(readFileSync(realPath)),
    sufficiency: sha256(readFileSync(suffPath)),
    correctedResult: sha256(readFileSync(resultPath))
  }
};
writeFileSync(outPath, JSON.stringify(out, null, 2) + "\n");
console.log(JSON.stringify({ out: outPath, summary, actionable: out.findings.actionableSufficiency, adapterOnly: out.findings.adapterOnlySufficiency, divergences: out.findings.divergences }, null, 2));
