import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { ContextKnowledge } from "../core/context/awareness.mjs";

const root = resolve(import.meta.dirname, "..");
const scopeUri = "viking://user/admin/memories/topics/context-states/";
const fact = (statement, extra = {}) => ({
  id: "F-state", nativeId: "F001", scopeUri, sourceUri: scopeUri + "state.md", docRevision: "r1",
  statement, evidenceLevel: "verified", answersGap: ["parameter"], entities: ["timeout"], ...extra
});
const unit = (text, extra = {}) => ({ id: "u-" + Math.random().toString(16).slice(2), seq: 1, role: "user", sourceKind: "user", kind: "user", text, visibility: "visible", ...extra });

const cases = [
  { id: "S1-unknown", description: "no visible knowledge", units: [], fact: fact("timeout 默认值是 900。"), expected: "unknown" },
  { id: "S2-fully-known", description: "identical visible assertion", units: [unit("timeout 默认值是 900。")], fact: fact("timeout 默认值是 900。"), expected: "fully_known" },
  { id: "S3-semantic-equivalent", description: "paraphrased same value", units: [unit("v1.4 固件通过 COM15 串口烧录。")], fact: fact("固件 v1.4 需要串口 COM15。", { entities: ["COM15"] }), expected: "fully_known" },
  { id: "S4-partial", description: "key mentioned without value", units: [unit("timeout 默认值")], fact: fact("timeout 默认值是 900。"), expected: "partially_known" },
  { id: "S5-conflict", description: "same key, different value", units: [unit("timeout 默认值是 900。")], fact: fact("timeout 默认值是 600。"), expected: "conflicted" },
  { id: "S6-outdated", description: "visible context has a newer version", units: [unit("v4.1 timeout 默认值是 900。")], fact: fact("v4.0 timeout 默认值是 600。", { validFrom: 100 }), expected: "outdated" },
  { id: "S7-compacted", description: "only a compaction summary mentions it", units: [unit("timeout 默认值是 900。", { visibility: "summary", sourceKind: "compaction" })], fact: fact("timeout 默认值是 900。"), expected: "visibility_unknown" },
  { id: "S8-official-recall", description: "official auto recall already provided it", units: [unit("timeout 默认值是 900。", { sourceKind: "plugin:openviking-memory" })], fact: fact("timeout 默认值是 900。"), expected: "fully_known" }
];

const embedder = null;
const rows = [];
for (const c of cases) {
  const ctx = new ContextKnowledge({ units: c.units, embedder });
  const out = ctx.classify(c.fact);
  rows.push({ id: c.id, description: c.description, expected: c.expected, state: out.state, increment: out.increment, reason: out.reason, correct: out.state === c.expected });
}
const counts = {
  total: rows.length, correct: rows.filter((r) => r.correct).length,
  byState: Object.fromEntries([...new Set(rows.map((r) => r.state))].map((s) => [s, rows.filter((r) => r.state === s).length]))
};
const report = {
  schemaVersion: 1, kind: "context-states-v1", generatedAt: new Date().toISOString(),
  scopeUri, embeddingUsed: false, counts, rows,
  limitations: [
    "Fixtures are synthetic control cases, not a human review set.",
    "Semantic-equivalence recognition uses a narrow guard: same version + shared entity + lexical score >= 0.55, with no embedding or model judgement; it does not generalise to arbitrary paraphrases or cross-language.",
    "Official recall is represented by its source.kind, not by a second live plugin call."
  ]
};
mkdirSync(resolve(root, "eval", "results"), { recursive: true });
const out = resolve(root, "eval", "results", "context-states-v1.json");
writeFileSync(out, JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
