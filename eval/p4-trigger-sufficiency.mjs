import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { resolve, dirname } from "node:path";
import { normalizeConfig } from "../core/config/schema.mjs";
import { NeedDetector } from "../core/need/detector.mjs";
import { createNeed } from "../core/need/model.mjs";
import { select } from "../core/select/pipeline.mjs";
import { FactGraph } from "../core/graph/index.mjs";
import { extractEntities, inferGapKinds } from "../core/facts/parser.mjs";
import { assessDecisionSufficiency, observeGates } from "../core/select/decision-sufficiency.mjs";

const root = resolve(import.meta.dirname, "..");
const runPath = resolve(root, "eval/results/p4-semantic-live/run-2026-12-06T11-39-45-227Z.json");
const resultPath = resolve(root, "docs/P4_SEMANTIC_LIVE_RESULT.json");
const casesPath = resolve(root, "docs/P4_SEMANTIC_CASES.json");
const realPath = resolve(root, "docs/P4_SEMANTIC_REAL_CASES.json");
const outPath = resolve(root, "docs/P4_TRIGGER_SUFFICIENCY_RESULT.json");
const statsPath = resolve(root, "docs/P4_TRIGGER_STATISTICS.json");
const runBytes = readFileSync(runPath);
const run = JSON.parse(runBytes.toString("utf8"));
const corrected = JSON.parse(readFileSync(resultPath, "utf8"));
const dev = JSON.parse(readFileSync(casesPath, "utf8")).cases;
const real = JSON.parse(readFileSync(realPath, "utf8")).cases;
const cases = [...dev.map((c) => ({ ...c, cohort: "development" })), ...real.map((c) => ({ ...c, cohort: "real_history" }))];
const byId = new Map(cases.map((c) => [c.id, c]));
const correctedById = new Map(corrected.cases.map((c) => [c.id, c]));
const expectedDev = new Set(corrected.triggerAudit.expected);

function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}
function pct(n, d) { return d ? Number((n / d).toFixed(4)) : null; }

const cfg = normalizeConfig({ mode: "shadow", scope: { project: "test-project" }, decision: { enabled: false } });
const fact = (candidate) => ({
  ...candidate,
  revision: "p4-r1",
  native: true,
  conditions: candidate.conditions ?? [],
  exceptions: candidate.exceptions ?? [],
  answersGap: inferGapKinds(candidate.statement, candidate.tags ?? []),
  answersGapSource: "inferred",
  entities: extractEntities(candidate.statement),
  relations: [],
  requires: [],
  scopeUri: "viking://user/admin/memories/topics/test-project/",
  docRevision: "p4-doc-1",
  fetchedAt: 0
});

function p3Path(cse) {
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
    needs: admitted.map((need) => ({
      id: need.id, ruleId: need.ruleId, kind: need.kind, gap: need.gap.type,
      focus: need.structure?.focus ?? null, requiredAttribute: need.structure?.requiredAttribute ?? null,
      blocking: need.blocking, question: need.question
    })),
    decision: decision.decision,
    groups: decision.groups.map((group) => ({ need: group.need, facts: group.facts.map((f) => f.id) })),
    abstained: decision.abstained,
    candidateCount: cse.candidates.length
  };
}

function sufficiencyFor(cse, row, p3) {
  const need = p3.needs.length
    ? { ...p3.needs[0], structure: { focus: p3.needs[0].focus, requiredAttribute: p3.needs[0].requiredAttribute }, entities: [], source: { type: "user-message" } }
    : createNeed({ id: "adapter-" + cse.id, kind: "knowledge", question: cse.taskContext, entities: [], gap: { type: "definition" }, structure: { focus: null, requiredAttribute: null } });
  const visibleText = [cse.taskContext, cse.decisionContext, ...(cse.visibleContext ?? [])].join("\n");
  const gates = observeGates({ need, candidates: cse.candidates, context: { visibleText } });
  const judgement = {
    need: row.l1.need, covered: row.l1.covered, applicability: row.l1.applicability,
    action: row.l1.action, selectedFactIds: row.l1.selectedFactIds ?? [], risk: "medium"
  };
  return { need, gates, judgement, result: assessDecisionSufficiency({ judgement, need, candidates: cse.candidates, context: { visibleText }, gates }) };
}

const rows = [];
for (const cse of cases) {
  const row = correctedById.get(cse.id);
  if (!row) throw new Error("missing corrected case " + cse.id);
  const p3 = p3Path(cse);
  const s = sufficiencyFor(cse, row, p3);
  rows.push({
    id: cse.id,
    cohort: cse.cohort,
    family: cse.family,
    taskContext: cse.taskContext,
    l1: row.l1,
    labelAction: row.label.action,
    l1Errors: row.l1Errors,
    finalErrors: row.l2PolicyErrors,
    oldTriggered: row.triggered,
    expectedTrigger: cse.cohort === "development" ? expectedDev.has(cse.id) : null,
    p3,
    sufficiency: {
      status: s.result.status,
      trigger: s.result.trigger,
      reasons: s.result.reasons,
      dimensions: s.result.dimensions,
      gates: s.gates
    },
    combinedTrigger: Boolean(row.triggered || s.result.trigger),
    p3NeedAdmitted: p3.needs.length > 0,
    sufficiencyActionable: Boolean(s.result.trigger && p3.needs.length > 0),
    // m58970 §2: a trigger opportunity is actionable only when the real P3
    // admitted a Need. The adapter's own trigger is not enough.
    potentialActionable: Boolean((row.triggered || s.result.trigger) && p3.needs.length > 0),
    l2Reachable: Boolean((row.triggered || s.result.trigger) && p3.needs.length > 0 && p3.decision === "inject"),
    combinedActionable: Boolean((row.triggered || s.result.trigger) && p3.needs.length > 0)
  });
}

const devRows = rows.filter((row) => row.cohort === "development");
const oldDev = devRows.filter((row) => row.oldTriggered);
const suffDev = devRows.filter((row) => row.sufficiency.trigger);
const combinedDev = devRows.filter((row) => row.combinedTrigger);
const actionableDev = devRows.filter((row) => row.combinedActionable);
function alignment(triggered) {
  const set = new Set(triggered.map((row) => row.id));
  const common = [...set].filter((id) => expectedDev.has(id));
  const missed = [...expectedDev].filter((id) => !set.has(id));
  const extra = [...set].filter((id) => !expectedDev.has(id));
  return {
    triggered: [...set].sort(),
    common: common.sort(),
    missedExpected: missed.sort(),
    unexpected: extra.sort(),
    precision: pct(common.length, set.size),
    recall: pct(common.length, expectedDev.size),
    counts: { triggered: set.size, common: common.length, missed: missed.length, unexpected: extra.length, expected: expectedDev.size }
  };
}

function cohortSummary(cohort) {
  const subset = cohort ? rows.filter((row) => row.cohort === cohort) : rows;
  const finalErrors = subset.filter((row) => row.finalErrors.length > 0);
  return {
    cases: subset.length,
    oldTriggered: subset.filter((row) => row.oldTriggered).length,
    sufficiencyTriggered: subset.filter((row) => row.sufficiency.trigger).length,
    combinedTriggeredIncludingAdapterOnly: subset.filter((row) => row.combinedTrigger).length,
    sufficiencyActionable: subset.filter((row) => row.sufficiencyActionable).length,
    potentialActionable: subset.filter((row) => row.potentialActionable).length,
    l2Reachable: subset.filter((row) => row.l2Reachable).length,
    l1ErrorCases: subset.filter((row) => row.l1Errors.length > 0).length,
    finalErrorCases: finalErrors.length,
    finalErrorsOnOldUntriggered: finalErrors.filter((row) => !row.oldTriggered).length,
    finalErrorsOnCombinedUntriggeredIncludingAdapterOnly: finalErrors.filter((row) => !row.combinedTrigger).length,
    finalErrorsNotOnActionablePath: finalErrors.filter((row) => !row.combinedActionable).length,
    sufficiencyFlagsL1Error: subset.filter((row) => row.sufficiency.trigger && row.l1Errors.length > 0).length,
    sufficiencyExtraOnCleanL1: subset.filter((row) => row.sufficiency.trigger && row.l1Errors.length === 0).length
  };
}

const statistics = {
  schemaVersion: 1,
  kind: "p4-trigger-statistics",
  generatedAt: new Date().toISOString(),
  modelCalls: 0,
  sourceRun: {
    path: "eval/results/p4-semantic-live/run-2026-12-06T11-39-45-227Z.json",
    sha256: sha256(runBytes),
    live: run.live,
    calls: run.calls,
    tokens: run.tokens,
    note: "Raw run is preserved unchanged. Its per-row l1Score/l2Score compare selectedFactIds even when the frozen label has no selectedFactIds; the corrected scorer in docs/P4_SEMANTIC_LIVE_RESULT.json is authoritative for this analysis."
  },
  scoringCorrection: {
    issue: "selected field compared against an empty frozen selection set",
    effect: "S01/S03/S07/R02/R03 were under-credited in the raw run; corrected per-case errors are used here, never rewritten into the raw file.",
    rawSha256: sha256(runBytes),
    correctedSha256: sha256(readFileSync(resultPath))
  },
  partition: {
    triggered: {
      cases: rows.filter((row) => row.oldTriggered).length,
      l1ErrorCases: rows.filter((row) => row.oldTriggered && row.l1Errors.length > 0).length,
      finalErrorCases: rows.filter((row) => row.oldTriggered && row.finalErrors.length > 0).length
    },
    untriggered: {
      cases: rows.filter((row) => !row.oldTriggered).length,
      l1ErrorCases: rows.filter((row) => !row.oldTriggered && row.l1Errors.length > 0).length,
      finalErrorCases: rows.filter((row) => !row.oldTriggered && row.finalErrors.length > 0).length
    },
    finalErrorsTotal: rows.filter((row) => row.finalErrors.length > 0).length,
    finalErrorsFromUntriggered: rows.filter((row) => !row.oldTriggered && row.finalErrors.length > 0).length
  },
  extraTriggerOutcomes: [...devRows, ...rows.filter((row) => row.cohort === "real_history")]
    .filter((row) => row.oldTriggered && row.expectedTrigger !== true)
    .map((row) => ({
      id: row.id,
      cohort: row.cohort,
      l1Errors: row.l1Errors,
      finalErrors: row.finalErrors,
      completeCorrection: row.l1Errors.length > 0 && row.finalErrors.length === 0,
      partialCorrection: row.l1Errors.length > 0 && row.finalErrors.length > 0 && row.finalErrors.length < row.l1Errors.length,
      selectedOnlyCorrection: row.l1Errors.includes("selected") && !row.finalErrors.includes("selected")
    })),
  cohorts: {
    all: cohortSummary(null),
    development: cohortSummary("development"),
    realHistory: cohortSummary("real_history")
  },
  alignment: {
    oldActualDevelopment: alignment(oldDev),
    sufficiencyOnlyDevelopment: alignment(suffDev),
    combinedDevelopmentIncludingAdapterOnly: alignment(combinedDev),
    combinedActionableDevelopment: alignment(actionableDev)
  },
  zeroModelCall: true,
  actionableNote: "m58970 §2: actionability requires a Need admitted by the real P3. Old adapter triggers without an admitted Need (S01/S03/S18/R01) are excluded. 'l2Reachable' additionally requires the real P3 to reach an inject decision; that is still not an actual model call or final production admission."
};

const result = {
  schemaVersion: 1,
  kind: "p4-trigger-sufficiency-result",
  generatedAt: new Date().toISOString(),
  status: "provisional_no_model_call",
  modelCalls: 0,
  decision: "P4-B remains PARTIAL; Tier-2/production not authorized.",
  question: "Can a deterministic Decision Sufficiency Check catch false-certainty L1 paths without a second semantic judge?",
  method: {
    check: "core/select/decision-sufficiency.mjs",
    inputs: "only observable task text, candidates, admitted P3 Need and P3 gate fields; no case id, no frozen label, no decisionContext rationale",
    tiers: ["hard_rejection", "sufficient", "semantic_uncertainty", "risk_deferred"],
    l2Policy: "only semantic_uncertainty / risk_deferred may request one joint semantic call; hard_rejection and sufficient never do",
    replayL2: "existing L2 responses are re-scored offline; no new request was sent"
  },
  rawStatistics: statistics,
  cases: rows,
  findings: {
    actionableSufficiency: {
      triggered: rows.filter((row) => row.sufficiency.trigger).length,
      actionable: rows.filter((row) => row.sufficiencyActionable).length,
      adapterOnly: rows.filter((row) => row.sufficiency.trigger && !row.sufficiencyActionable).map((row) => row.id),
      potentialActionable: rows.filter((row) => row.potentialActionable).length,
      l2Reachable: rows.filter((row) => row.l2Reachable).length,
      finalErrorsOnNoTriggerPath: rows.filter((row) => row.finalErrors.length > 0 && !row.combinedTrigger).map((row) => row.id),
      finalErrorsNotOnActionablePath: rows.filter((row) => row.finalErrors.length > 0 && !row.combinedActionable).map((row) => row.id)
    },
    correctedPartition: {
      triggeredL1Errors: statistics.partition.triggered.l1ErrorCases,
      triggeredFinalErrors: statistics.partition.triggered.finalErrorCases,
      untriggeredL1Errors: statistics.partition.untriggered.l1ErrorCases,
      untriggeredFinalErrors: statistics.partition.untriggered.finalErrorCases,
      finalErrorsFromUntriggered: statistics.partition.finalErrorsFromUntriggered
    },
    falseCertaintyCases: rows.filter((row) => ["S02", "S05", "S06", "S08", "S13", "S14", "S15"].includes(row.id)).map((row) => ({
      id: row.id, l1Errors: row.l1Errors, status: row.sufficiency.status, reasons: row.sufficiency.reasons
    })),
    residual: rows.filter((row) => row.finalErrors.length > 0).map((row) => ({
      id: row.id, finalErrors: row.finalErrors, oldTriggered: row.oldTriggered, newTriggered: row.sufficiency.trigger
    })),
    limitations: [
      "The check is evaluated only on the frozen 30-case development set; it is not a production calibration.",
      "The L1 adapter is not the full in-process P3 selector; P4_P3_CONSISTENCY reports the divergence separately.",
      "Newly triggered cases without an existing L2 response are unassessed; no model call was made to fill them.",
      "The check does not resolve S05 by a label; it reports a generic decision-shape mismatch (definition fact vs property/reachability question).",
      "Risk is fixed at medium in this replay; high-risk deferral is covered by unit tests, not by these fixtures."
    ]
  }
};

mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, JSON.stringify(result, null, 2) + "\n");
writeFileSync(statsPath, JSON.stringify(statistics, null, 2) + "\n");
console.log(JSON.stringify({
  out: outPath,
  stats: statsPath,
  rows: rows.length,
  sufficiencyTriggered: rows.filter((row) => row.sufficiency.trigger).length,
  combinedTriggered: rows.filter((row) => row.combinedTrigger).length,
  potentialActionable: rows.filter((row) => row.potentialActionable).length,
  l2Reachable: rows.filter((row) => row.l2Reachable).length,
  alignment: statistics.alignment
}, null, 2));
