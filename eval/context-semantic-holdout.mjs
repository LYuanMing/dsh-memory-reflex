import fs from "node:fs";
import { ContextKnowledge, contextUnitsFromMessages } from "../core/context/awareness.mjs";
const scopeUri = "viking://user/admin/memories/topics/openviking/";
const sourceUri = scopeUri + "semantic-holdout.md";
function fact(statement, entities, answersGap, id) { return { id, nativeId: id, revision: "rev-" + id, statement, tags: ["结论"], evidenceLevel: "observation", evidenceLevels: ["observation"], evidenceStatus: "observation", conditions: [], exceptions: [], answersGap, entities, relations: [], requires: [], sourceUri, scopeUri, docRevision: "doc-" + id, span: null, negation: false, hedge: false, assertionType: "assertion", lifecycleStatus: "current", sourceOrder: 1 }; }
function msg(id, text) { return { id, role: "user", source: { kind: "user" }, content: [{ type: "text", text }] }; }
const F = {
  concurrent: fact("OpenViking 的 max_concurrent 为 2。", ["OpenViking", "max_concurrent"], ["parameter"], "H-F1"),
  timeout: fact("OpenViking 的 timeout 为 300 秒。", ["OpenViking", "timeout"], ["parameter"], "H-F2"),
  tokens: fact("OpenViking 的 max_tokens 为 6000。", ["OpenViking", "max_tokens"], ["parameter"], "H-F3")
};
const cases = [
  ["H-01", "negation", "conflicted", "inject", F.concurrent, "OpenViking 的 max_concurrent 并不是 2。"],
  ["H-02", "negation", "conflicted", "inject", F.timeout, "OpenViking 的 timeout 不等于 300 秒。"],
  ["H-03", "negation", "conflicted", "inject", F.tokens, "OpenViking 的 max_tokens 并非 6000。"],
  ["H-04", "outdated", "outdated", "inject", F.concurrent, "OpenViking 的 max_concurrent 为 1（旧版本）。"],
  ["H-05", "outdated", "outdated", "inject", F.timeout, "OpenViking 的 timeout 为 200 秒（历史值）。"],
  ["H-06", "outdated", "outdated", "inject", F.concurrent, "OpenViking 的 max_concurrent 为 1（已过时）。"]
];
const rows = [];
for (const [id, category, expectedState, expected, f, text] of cases) {
  const ck = new ContextKnowledge({ units: contextUnitsFromMessages([msg("m-" + id, text)]) });
  const v = ck.classify(f);
  const suppressed = v.increment === 0;
  rows.push({ id, category, expectedState, expected, state: v.state, reason: v.reason, increment: v.increment, suppressed, correctState: v.state === expectedState, correctDecision: expected === "suppress" ? suppressed : !suppressed, similarity: v.similarity ?? null });
}
const summary = { cases: rows.length, stateAccuracy: rows.filter(r => r.correctState).length / rows.length, decisionAccuracy: rows.filter(r => r.correctDecision).length / rows.length, rows, generatedAt: new Date().toISOString() };
const out = process.env.CONTEXT_HOLDOUT_OUT ?? "eval/results/context-semantic-holdout.json";
fs.writeFileSync(out, JSON.stringify(summary, null, 2));
console.log(JSON.stringify({ stateAccuracy: summary.stateAccuracy, decisionAccuracy: summary.decisionAccuracy, states: rows.map(r => [r.id, r.state, r.reason]) }, null, 2));
