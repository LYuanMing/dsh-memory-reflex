import fs from "node:fs";
import path from "node:path";
import { ContextKnowledge, contextUnitsFromMessages, contextUnitsFromLog } from "../core/context/awareness.mjs";

const root = process.cwd();
const scopeUri = "viking://user/admin/memories/topics/openviking/";
const sourceUri = scopeUri + "semantic-context.md";
function fact(statement, entities, answersGap, id) {
  return {
    id, nativeId: id, revision: "rev-" + id, statement,
    tags: ["结论", "未独立核验"], evidenceLevel: "observation", evidenceLevels: ["observation"],
    evidenceStatus: "observation", conditions: [], exceptions: [], answersGap,
    entities, relations: [], requires: [], sourceUri, scopeUri, docRevision: "doc-" + id,
    span: null, negation: false, hedge: false, assertionType: "assertion",
    lifecycleStatus: "current", sourceOrder: 1
  };
}
function msg(id, text) {
  return { id, role: "user", source: { kind: "user" }, content: [{ type: "text", text }] };
}
const F = {
  concurrent: fact("OpenViking 的 max_concurrent 为 2。", ["OpenViking", "max_concurrent"], ["parameter"], "S-F1"),
  timeout: fact("OpenViking 的 timeout 为 300 秒。", ["OpenViking", "timeout"], ["parameter"], "S-F2"),
  tokens: fact("OpenViking 的 max_tokens 为 6000。", ["OpenViking", "max_tokens"], ["parameter"], "S-F3"),
  condition: fact("如果启用 VLM，OpenViking 的 max_concurrent 为 2。", ["OpenViking", "max_concurrent"], ["parameter"], "S-F4"),
  old: fact("OpenViking 的 max_concurrent 为 2（v2.0）。", ["OpenViking", "max_concurrent"], ["parameter"], "S-F5"),
  cap: fact("OpenViking 的 max_concurrent 上限为 2。", ["OpenViking", "max_concurrent"], ["parameter"], "S-F6"),
};
const cases = [
  ["S-01", "exact", "fully_known", "suppress", F.concurrent, { kind: "visible", messages: [msg("m1", "OpenViking 的 max_concurrent 为 2。")] }],
  ["S-02", "exact", "fully_known", "suppress", F.timeout, { kind: "visible", messages: [msg("m2", "OpenViking 的 timeout 为 300 秒。")] }],
  ["S-03", "zh_paraphrase", "fully_known", "suppress", F.concurrent, { kind: "visible", messages: [msg("m3", "OpenViking 的并发上限是 2。")] }],
  ["S-04", "zh_paraphrase", "fully_known", "suppress", F.cap, { kind: "visible", messages: [msg("m4", "OpenViking 最多允许 2 个并发请求。")] }],
  ["S-05", "en_paraphrase", "fully_known", "suppress", F.concurrent, { kind: "visible", messages: [msg("m5", "OpenViking max_concurrent is 2.")] }],
  ["S-06", "en_paraphrase", "fully_known", "suppress", F.timeout, { kind: "visible", messages: [msg("m6", "The OpenViking timeout is 300 seconds.")] }],
  ["S-07", "multi_message", "fully_known", "suppress", F.concurrent, { kind: "visible", messages: [msg("m7", "OpenViking 的 max_concurrent"), msg("m8", "为 2。")] }],
  ["S-08", "multi_message", "fully_known", "suppress", F.timeout, { kind: "visible", messages: [msg("m9", "OpenViking 的 timeout 默认为"), msg("m10", "300 秒。")] }],
  ["S-09", "unit_equivalent", "fully_known", "suppress", F.tokens, { kind: "visible", messages: [msg("m11", "OpenViking 的 max_tokens 为 6k。")] }],
  ["S-10", "unit_equivalent", "fully_known", "suppress", F.timeout, { kind: "visible", messages: [msg("m12", "OpenViking 的 timeout 为 5 分钟。")] }],
  ["S-11", "condition_missing", "condition_missing", "inject", F.condition, { kind: "visible", messages: [msg("m13", "OpenViking 的 max_concurrent 为 2。")] }],
  ["S-12", "condition_missing", "condition_missing", "inject", F.condition, { kind: "visible", messages: [msg("m14", "max_concurrent 默认是 2。")] }],
  ["S-13", "negation", "conflicted", "inject", F.concurrent, { kind: "visible", messages: [msg("m15", "OpenViking 的 max_concurrent 不是 2，而是 4。")] }],
  ["S-14", "negation", "conflicted", "inject", F.timeout, { kind: "visible", messages: [msg("m16", "OpenViking 的 timeout 并不是 300 秒。")] }],
  ["S-15", "outdated", "outdated", "inject", F.old, { kind: "visible", messages: [msg("m17", "OpenViking 的 max_concurrent 为 1（v1.0）。")] }],
  ["S-16", "outdated", "outdated", "inject", F.old, { kind: "visible", messages: [msg("m18", "OpenViking 的 max_concurrent 为 1（旧版本）。")] }],
  ["S-17", "visibility_unknown", "visibility_unknown", "inject", F.concurrent, { kind: "summary", text: "Earlier the user configured OpenViking limits." }],
  ["S-18", "visibility_unknown", "visibility_unknown", "inject", F.timeout, { kind: "summary", text: "A previous turn discussed OpenViking timeout settings." }],
  ["S-19", "conflicted", "conflicted", "inject", F.concurrent, { kind: "visible", messages: [msg("m19", "OpenViking 的 max_concurrent 为 4。")] }],
  ["S-20", "conflicted", "conflicted", "inject", F.timeout, { kind: "visible", messages: [msg("m20", "OpenViking 的 timeout 为 600 秒。")] }]
];
function units(ctx) {
  if (ctx.kind === "visible") return contextUnitsFromMessages(ctx.messages);
  if (ctx.kind === "summary") return contextUnitsFromLog([{ seq: 1, type: "compaction/summary", data: { message: msg("sum", ctx.text) } }]);
  return contextUnitsFromLog([{ seq: 1, type: "user/message", data: msg("rep", ctx.text), surfaceOp: { op: "replace", startSeq: 1, endSeq: 1 } }]);
}
const rows = [];
for (const [id, category, expectedState, expected, f, ctx] of cases) {
  const ck = new ContextKnowledge({ units: units(ctx) });
  const v = ck.classify(f);
  const suppressed = v.increment === 0;
  rows.push({ id, category, expectedState, expected, state: v.state, increment: v.increment, reason: v.reason, suppressed,
    correctState: v.state === expectedState, correctDecision: expected === "suppress" ? suppressed : !suppressed,
    similarity: v.similarity ?? null });
}
const suppress = rows.filter(r => r.expected === "suppress");
const inject = rows.filter(r => r.expected === "inject");
const summary = {
  cases: rows.length,
  stateAccuracy: rows.filter(r => r.correctState).length / rows.length,
  decisionAccuracy: rows.filter(r => r.correctDecision).length / rows.length,
  knownSuppressionRate: suppress.length ? suppress.filter(r => r.suppressed).length / suppress.length : null,
  novelKnowledgeRecall: inject.length ? inject.filter(r => !r.suppressed).length / inject.length : null,
  falseSuppressionRate: inject.length ? inject.filter(r => r.suppressed).length / inject.length : null,
  byCategory: Object.fromEntries([...new Set(rows.map(r => r.category))].map(c => {
    const g = rows.filter(r => r.category === c);
    return [c, { total: g.length, stateCorrect: g.filter(r => r.correctState).length, decisionCorrect: g.filter(r => r.correctDecision).length }];
  }))
};
const out = { schemaVersion: 1, kind: "context-semantic-evaluation-v1", generatedAt: new Date().toISOString(), dataset: "eval/context-semantic-eval.mjs", labelSource: "assistant_curated", summary, rows };
fs.mkdirSync(path.join(root, "eval/results"), { recursive: true });
fs.writeFileSync(path.join(root, "eval/results/context-semantic-evaluation.json"), JSON.stringify(out, null, 2) + "\n");
const lines = ["# Context semantic evaluation", "", "Cases: " + summary.cases, "", "| metric | value |", "| --- | --- |",
  "| state accuracy | " + summary.stateAccuracy.toFixed(4) + " |", "| decision accuracy | " + summary.decisionAccuracy.toFixed(4) + " |",
  "| known suppression | " + (summary.knownSuppressionRate ?? 0).toFixed(4) + " |", "| novel recall | " + (summary.novelKnowledgeRecall ?? 0).toFixed(4) + " |",
  "| false suppression | " + (summary.falseSuppressionRate ?? 0).toFixed(4) + " |", "", "| id | category | expected | actual | reason |", "| --- | --- | --- | --- | --- |",
  ...rows.map(r => "| " + r.id + " | " + r.category + " | " + r.expectedState + " | " + r.state + " | " + r.reason + " |")];
fs.writeFileSync(path.join(root, "eval/results/context-semantic-evaluation.md"), lines.join("\n") + "\n");
console.log(JSON.stringify(summary, null, 2));
