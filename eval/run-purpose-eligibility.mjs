import { writeFileSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { normalizeConfig } from "../core/config/schema.mjs";
import { createNeed } from "../core/need/model.mjs";
import { assessKnowledgeValidity } from "../core/select/validity.mjs";

const root = resolve(import.meta.dirname, "..");
const scope = "viking://user/admin/memories/topics/openviking/";
const config = normalizeConfig({ mode: "active", scope: { project: "openviking" } });
config.scope.scopeUri = scope;
const now = Date.parse("2026-12-01T00:00:00Z");

const states = {
  eligible_current: { lifecycleStatus: "current", eligibilityStatus: "eligible", evidenceLevel: "verified", assertionType: "assertion" },
  unknown_conditional: { lifecycleStatus: "unknown", eligibilityStatus: "conditional", resolutionStatus: "conditions_unknown", assertionType: "assertion" },
  unknown_unflagged: { lifecycleStatus: "unknown", evidenceLevel: "decision", assertionType: "assertion" },
  superseded: { lifecycleStatus: "superseded", eligibilityStatus: "eligible", supersededBy: ["asrt-new"], assertionType: "assertion" },
  ineligible: { lifecycleStatus: "current", eligibilityStatus: "ineligible", evidenceLevel: "verified", assertionType: "assertion" },
  risk_blocked: { lifecycleStatus: "current", eligibilityStatus: "eligible", evidenceLevel: "verified", riskOverlay: { level: "block", reason: "confirmed risk" }, assertionType: "assertion" },
  expired: { lifecycleStatus: "current", eligibilityStatus: "eligible", evidenceLevel: "verified", validUntil: "2026-11-30T00:00:00Z", assertionType: "assertion" },
  source_backed_current: { lifecycleStatus: "current", eligibilityStatus: "eligible", evidenceLevel: "user_reported", assertionType: "observation" }
};
const purposes = {
  current: { question: "当前 timeout 的值是多少？", kind: "knowledge", gap: "parameter" },
  procedure: { question: "配置 timeout 的操作步骤是什么？", kind: "procedure", gap: "step" },
  historical: { question: "历史上 timeout 的旧值是什么？", kind: "knowledge", gap: "parameter" },
  definition: { question: "timeout 是什么？", kind: "knowledge", gap: "definition" }
};
const expected = {
  eligible_current: { current: "valid", procedure: "valid", historical: "valid", definition: "valid" },
  unknown_conditional: { current: "conditional", procedure: "conditional", historical: "conditional", definition: "conditional" },
  unknown_unflagged: { current: "conditional", procedure: "conditional", historical: "conditional", definition: "conditional" },
  superseded: { current: "invalid", procedure: "invalid", historical: "historical", definition: "invalid" },
  ineligible: { current: "invalid", procedure: "invalid", historical: "invalid", definition: "invalid" },
  risk_blocked: { current: "invalid", procedure: "invalid", historical: "invalid", definition: "invalid" },
  expired: { current: "invalid", procedure: "invalid", historical: "historical", definition: "invalid" },
  source_backed_current: { current: "conditional", procedure: "valid", historical: "valid", definition: "valid" }
};
const rows = [];
for (const [state, fields] of Object.entries(states)) {
  for (const [purpose, p] of Object.entries(purposes)) {
    const fact = { id: "F-" + state, statement: "timeout 为 30 秒。", sourceUri: scope + "purpose-matrix.md", scopeUri: scope, ...fields };
    const need = createNeed({ id: "n-" + state + "-" + purpose, kind: p.kind, question: p.question, entities: ["timeout"], gap: { type: p.gap, description: p.gap }, blocking: true, step: 1, scopeUri: scope, structure: { focus: "timeout", goal: p.question } });
    const result = assessKnowledgeValidity({ fact, need, config, now });
    const want = expected[state][purpose];
    rows.push({ state, purpose, question: p.question, status: result.status, reason: result.reason, marker: result.marker ?? null, expected: want, correct: result.status === want });
  }
}
const bad = rows.filter((r) => !r.correct);
const byState = {};
for (const row of rows) {
  const b = byState[row.state] ?? { total: 0, correct: 0, statuses: {} };
  b.total++;
  if (row.correct) b.correct++;
  b.statuses[row.purpose] = row.status;
  byState[row.state] = b;
}
const summary = { schemaVersion: 1, kind: "purpose-eligibility-matrix-v1", cases: rows.length, correct: rows.length - bad.length, accuracy: (rows.length - bad.length) / rows.length, failures: bad, byState, generatedAt: new Date().toISOString() };
mkdirSync(join(root, "eval", "results"), { recursive: true });
writeFileSync(join(root, "eval", "results", "purpose-eligibility-20261201.json"), JSON.stringify({ ...summary, rows }, null, 2));
const md = ["# Purpose-specific knowledge eligibility", "", "| state | current | procedure | historical | definition |", "|---|---|---|---|---|"];
for (const [state, b] of Object.entries(byState)) md.push("| " + state + " | " + b.statuses.current + " | " + b.statuses.procedure + " | " + b.statuses.historical + " | " + b.statuses.definition + " |");
md.push("", "Cases " + summary.cases + ", correct " + summary.correct + ", failures " + bad.length + ".", "Unknown lifecycle is never returned as valid; historical facts are allowed only for historical questions; ineligible/risk-blocked facts are rejected for every purpose.");
writeFileSync(join(root, "eval", "results", "purpose-eligibility-20261201.md"), md.join("\n") + "\n");
console.log(JSON.stringify(summary, null, 2));
