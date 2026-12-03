import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const expectedPath = join(root, "eval", "decision-suite", "expected-facts.json");
const expected = JSON.parse(readFileSync(expectedPath, "utf8")).tasks;
const resultFiles = process.argv.slice(2);
if (resultFiles.length === 0) {
  console.error("usage: node eval/need-level-uotr.mjs <result.json> [...]");
  process.exit(2);
}

function readJsonl(file) {
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8").split(/\r?\n/).filter(Boolean).map((line) => {
    try { return JSON.parse(line); } catch { return null; }
  }).filter(Boolean);
}

function armBase(arm) {
  return String(arm).replace(/-r\d+$/, "");
}

const needs = [];
const sources = [];
for (const file of resultFiles) {
  const abs = resolve(file);
  const result = JSON.parse(readFileSync(abs, "utf8"));
  sources.push({ file: abs.replace(root + "\\", "").replaceAll("\\", "/"), runId: result.runId });
  for (const entry of result.results ?? []) {
    if (!entry.auditDir || !expected[entry.task]) continue;
    const decisions = readJsonl(join(entry.auditDir, "decisions.jsonl"));
    const ledger = readJsonl(join(entry.auditDir, "injection-ledger.jsonl"));
    const admitted = decisions.filter((row) => row.kind === "need_admitted");
    for (const need of admitted) {
      const start = decisions.findIndex((row) => row.ts === need.ts);
      const decision = decisions.slice(start + 1).find((row) => row.kind === "pre_step_decision" && row.needs?.some((item) => item.id === need.id));
      if (!decision) {
        needs.push({ runId: result.runId, task: entry.task, arm: entry.arm, repeat: entry.repeat ?? 1, needId: need.id, kind: need.needKind, gap: need.gap, rule: need.ruleId, noDecision: true, candidateOnTime: false, usefulSelected: false, usefulOnTime: false });
        continue;
      }
      const candidate = decision.candidates?.find((item) => item.need === need.id);
      const ids = candidate?.candidateIds ?? [];
      const group = decision.groups?.find((item) => item.need === need.id);
      const selected = group?.facts ?? [];
      const expectedId = expected[entry.task].factId;
      const usage = decisions.slice(decisions.indexOf(decision) + 1).find((row) => row.kind === "assistant_usage");
      const line = ledger.find((row) => (Array.isArray(row.needIds) ? row.needIds.includes(need.id) : row.needId === need.id));
      const delivered = Boolean(line) && (!usage || Date.parse(line.ts) <= Date.parse(usage.ts));
      needs.push({
        runId: result.runId,
        task: entry.task,
        arm: entry.arm,
        baseArm: armBase(entry.arm),
        repeat: entry.repeat ?? 1,
        needId: need.id,
        kind: need.needKind,
        gap: need.gap,
        rule: need.ruleId,
        decision: decision.decision,
        candidates: ids.length,
        candidateOnTime: ids.includes(expectedId),
        usefulSelected: selected.includes(expectedId),
        delivered,
        usefulOnTime: selected.includes(expectedId) && delivered
      });
    }
  }
}

function summarize(rows) {
  const count = (key) => rows.filter((row) => row[key]).length;
  return {
    needs: rows.length,
    candidateOnTime: count("candidateOnTime"),
    usefulSelected: count("usefulSelected"),
    usefulOnTime: count("usefulOnTime"),
    candidateOnTimeRate: rows.length ? count("candidateOnTime") / rows.length : 0,
    usefulOnTimeRate: rows.length ? count("usefulOnTime") / rows.length : 0,
    byKind: Object.fromEntries([...new Set(rows.map((row) => row.kind))].sort().map((kind) => [kind, rows.filter((row) => row.kind === kind).length]))
  };
}

const byTaskArm = {};
for (const row of needs) {
  const key = row.task + "|" + (row.baseArm ?? row.arm);
  (byTaskArm[key] ??= []).push(row);
}
const summary = {
  schemaVersion: 1,
  kind: "need-level-useful-on-time-recall",
  generatedAt: new Date().toISOString(),
  definition: "Denominator is every admitted need in the selected runs. candidateOnTime means the task's expected fact was in that need's candidate pool before its first decision. usefulOnTime additionally requires the expected fact to be selected and its injection ledger entry to persist before the next assistant usage. It does not prove the model attended to or used the fact.",
  expected,
  sources,
  overall: summarize(needs),
  byTaskArm: Object.fromEntries(Object.entries(byTaskArm).map(([key, rows]) => [key, summarize(rows)])),
  needs
};
const outPath = process.env.UOTR_OUT ?? join(root, "eval", "results", "need-level-uotr.json");
writeFileSync(outPath, JSON.stringify(summary, null, 2) + "\n", "utf8");
console.log(JSON.stringify({ outPath, overall: summary.overall, byTaskArm: summary.byTaskArm }, null, 2));
