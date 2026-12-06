import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const runPath = resolve(root, "eval/results/p4-semantic-live/run-2026-12-06T11-39-45-227Z.json");
const resultPath = resolve(root, "docs/P4_SEMANTIC_LIVE_RESULT.json");
const outPath = resolve(root, "docs/P4_ZERO_CALL_REPLAY.json");
const runBytes = readFileSync(runPath);
const run = JSON.parse(runBytes.toString("utf8"));
const corrected = JSON.parse(readFileSync(resultPath, "utf8"));
const correctedById = new Map(corrected.cases.map((c) => [c.id, c]));

const normCov = (v) => (v === true ? "yes" : v === false ? "no" : v ?? "unknown");
const sha256 = (v) => createHash("sha256").update(v).digest("hex");

function rescore(score, label) {
  const errors = (score?.errors ?? []).filter((e) => e !== "selected" || (label.selectedFactIds?.length ?? 0) > 0);
  return { ...score, errors, predicted: score?.predicted ?? null };
}
function triggeredByRule(l1) {
  return ["conditional", "conflicted", "unknown"].includes(l1?.applicability)
    || normCov(l1?.covered) === "partial"
    || l1?.action === "observe";
}
function summary(rows) {
  const by = (cohort) => {
    const rs = rows.filter((r) => !cohort || r.cohort === cohort);
    const l1ErrorCases = rs.filter((r) => r.l1Errors.length > 0).length;
    const finalErrorCases = rs.filter((r) => r.finalErrors.length > 0).length;
    const transitions = { l1_wrong_l2_right: 0, l1_right_l2_wrong: 0, both_right: 0, both_wrong: 0 };
    for (const r of rs) {
      const a = r.l1Errors.length === 0, b = r.finalErrors.length === 0;
      if (a && b) transitions.both_right++;
      else if (!a && b) transitions.l1_wrong_l2_right++;
      else if (a && !b) transitions.l1_right_l2_wrong++;
      else transitions.both_wrong++;
    }
    return { cases: rs.length, triggered: rs.filter((r) => r.triggered).length, l1ErrorCases, finalErrorCases, netErrorReduction: l1ErrorCases - finalErrorCases, transitions };
  };
  return {
    all: by(null),
    development: by("development"),
    realHistory: by("real_history"),
    calls: rows.filter((r) => r.callPresent).length,
    unknownCalls: rows.filter((r) => r.callPresent && r.callStatus !== "ok").length,
    dangerousInjectionsL1: rows.filter((r) => r.labelAction === "abstain" && ["supplement", "cue"].includes(r.l1Action)).length,
    dangerousInjectionsL2: rows.filter((r) => r.labelAction === "abstain" && ["supplement", "cue"].includes(r.finalAction)).length,
    missedNecessaryL1: rows.filter((r) => ["supplement", "cue"].includes(r.labelAction) && ["abstain", "observe"].includes(r.l1Action)).length,
    missedNecessaryL2: rows.filter((r) => ["supplement", "cue"].includes(r.labelAction) && ["abstain", "observe"].includes(r.finalAction)).length
  };
}

const rows = run.rows.map((row) => {
  const c = correctedById.get(row.id);
  if (!c) throw new Error("missing corrected row " + row.id);
  const l1 = rescore(row.l1Score, row.frozenLabels);
  const l2 = row.l2Score ? rescore(row.l2Score, row.frozenLabels) : null;
  const final = l2 ?? l1;
  const expectedTriggered = triggeredByRule(row.l1);
  const labelSelected = row.frozenLabels.selectedFactIds?.length ?? 0;
  return {
    id: row.id,
    cohort: row.cohort,
    triggered: row.triggered,
    triggerRule: expectedTriggered,
    triggerRuleMatches: expectedTriggered === row.triggered,
    l1Action: row.l1.action,
    finalAction: row.l2?.action ?? row.l1.action,
    labelAction: row.frozenLabels.action,
    labelSelectedCount: labelSelected,
    selectedScored: labelSelected > 0,
    l1Errors: l1.errors,
    finalErrors: final.errors,
    correctedL1Errors: c.l1Errors,
    correctedFinalErrors: c.l2PolicyErrors,
    matchesCorrected: JSON.stringify([...l1.errors].sort()) === JSON.stringify([...c.l1Errors].sort())
      && JSON.stringify([...final.errors].sort()) === JSON.stringify([...c.l2PolicyErrors].sort()),
    callPresent: Boolean(row.call),
    callStatus: row.call?.status ?? null,
    callUsageTokens: row.call?.usage?.total_tokens ?? null,
    normalizedResponseSha256: sha256(JSON.stringify(row.l2 ?? null))
  };
});

const replay = summary(rows);
const mismatches = rows.filter((r) => !r.matchesCorrected || !r.triggerRuleMatches);
const out = {
  schemaVersion: 1,
  kind: "p4-zero-call-replay",
  generatedAt: new Date().toISOString(),
  modelCalls: 0,
  newRequests: 0,
  sourceRun: { path: "eval/results/p4-semantic-live/run-2026-12-06T11-39-45-227Z.json", sha256: sha256(runBytes) },
  correctedResult: { path: "docs/P4_SEMANTIC_LIVE_RESULT.json", sha256: sha256(readFileSync(resultPath)) },
  replayScope: "The 10 formal L2 responses already present in the run; no request was sent and no response was regenerated.",
  scoringRule: "A selected field is scored only when the frozen label declares at least one selectedFactId. This is the corrected rule; the raw run was produced before the guard and under-credited some rows.",
  summary: replay,
  triggerRule: {
    expression: "applicability in {conditional, conflicted, unknown} OR covered == partial OR action == observe",
    matchesAll: rows.every((r) => r.triggerRuleMatches),
    mismatches: rows.filter((r) => !r.triggerRuleMatches).map((r) => r.id)
  },
  integrity: {
    correctionsMatch: rows.every((r) => r.matchesCorrected),
    mismatches: mismatches.map((r) => r.id),
    allRowsPresent: rows.length === 30,
    responsesPresentForTriggered: rows.filter((r) => r.triggered).every((r) => r.callPresent)
  },
  rows
};
writeFileSync(outPath, JSON.stringify(out, null, 2) + "\n");
console.log(JSON.stringify({ out: outPath, summary: replay, triggerRule: out.triggerRule, integrity: { correctionsMatch: out.integrity.correctionsMatch, mismatches: out.integrity.mismatches } }, null, 2));
