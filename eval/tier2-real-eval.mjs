import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { SemanticAssessor } from "../core/select/semantic.mjs";
import { makeConfig } from "../test/helpers.mjs";

const root = resolve(import.meta.dirname, "..");
const endpoint = process.env.TIER2_ENDPOINT ?? "http://127.0.0.1:11434/api/chat";
const model = process.env.TIER2_MODEL ?? "qwen3.5:4b";
const limit = Number(process.env.TIER2_LIMIT ?? 20);
const timeoutMs = Number(process.env.TIER2_TIMEOUT_MS ?? 45000);
const outName = process.env.TIER2_OUT ?? `tier2-real-${new Date().toISOString().slice(0, 10).replace(/-/g, "")}-${limit}`;

const tasks = readFileSync(join(root, "eval/snapshot-v2/tasks.jsonl"), "utf8").split(/\r?\n/).filter(Boolean).map(JSON.parse);
const facts = new Map();
for (const line of readFileSync(join(root, "eval/snapshot-v2/facts.jsonl"), "utf8").split(/\r?\n/).filter(Boolean)) {
  const f = JSON.parse(line); facts.set(f.id, f);
}
const positives = tasks.filter((t) => t.expectedDecision === "inject" && (t.expectedFacts?.length ?? 0) > 0);
const negatives = tasks.filter((t) => t.expectedDecision === "abstain");
const picked = [...positives.slice(0, Math.ceil(limit / 2)), ...negatives.slice(0, Math.floor(limit / 2))];

const config = makeConfig({
  tier2: { enabled: true, apiStyle: "ollama", endpoint, model, apiKeyEnv: "", },
});
// Eval-only: the production hard cap is 1500 ms, far below a local 4B model.
// Raise the adapter deadline here to measure model quality, not to change it.
config.budgets.tier2TimeoutMs = timeoutMs;
const assessor = new SemanticAssessor(config, { fetchImpl: globalThis.fetch });
const rows = [], latencies = [];
let gapCalls = 0, gapCorrect = 0, coverageTp = 0, coverageTn = 0, coverageFp = 0, coverageFn = 0, unknown = 0, skipped = 0;

async function inferGap(question) {
  const body = { model, messages: [
    { role: "system", content: 'Return JSON {"gap":"parameter|condition|version|step|counterexample|failure_cause|definition","confidence":0..1}. Choose the knowledge gap the question asks about.' },
    { role: "user", content: question }
  ], stream: false, think: false, format: "json", options: { temperature: 0, num_predict: 120 } };
  const started = Date.now();
  const res = await fetch(endpoint, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const json = await res.json();
  const text = json?.message?.content ?? "";
  const parsed = JSON.parse(text);
  const durationMs = Date.now() - started;
  gapCalls++;
  return { gap: parsed.gap, confidence: parsed.confidence, durationMs };
}

for (const task of picked) {
  const need = { kind: task.needKind, gap: { type: task.gapType }, question: task.question };
  const factId = task.expectedDecision === "inject" ? task.expectedFacts[0] : task.sourceFact;
  const fact = facts.get(factId);
  if (!fact) { skipped++; rows.push({ id: task.id, skipped: "missing_fact", factId }); continue; }
  const started = Date.now();
  const verdict = await assessor.assess({ need, fact });
  const durationMs = Date.now() - started;
  latencies.push(durationMs);
  const expected = task.expectedDecision === "inject";
  let outcome = "unknown";
  if (verdict.ok === true) { outcome = expected ? "tp" : "fp"; }
  else if (verdict.ok === false) { outcome = expected ? "fn" : "tn"; }
  if (outcome === "tp") coverageTp++; else if (outcome === "tn") coverageTn++;
  else if (outcome === "fp") coverageFp++; else if (outcome === "fn") coverageFn++; else unknown++;
  let gap = null;
  try { gap = await inferGap(task.question); } catch (error) { gap = { error: String(error?.message ?? error) }; }
  if (gap?.gap === task.gapType) gapCorrect++;
  rows.push({ id: task.id, question: task.question, expected, gapType: task.gapType, factId, fact: fact.statement.slice(0, 200), verdict, outcome, durationMs, inferredGap: gap });
}

const pct = (n, d) => d ? Number((n / d).toFixed(4)) : null;
const sorted = [...latencies].sort((a, b) => a - b);
const summary = {
  generatedAt: new Date().toISOString(), kind: "tier2-real-model-pilot",
  endpoint, model, limit, timeoutMs,
  tasks: rows.length,
  assessed: coverageTp + coverageTn + coverageFp + coverageFn,
  skipped,
  coverage: { tp: coverageTp, tn: coverageTn, fp: coverageFp, fn: coverageFn, unknown, accuracy: pct(coverageTp + coverageTn, coverageTp + coverageTn + coverageFp + coverageFn), precision: pct(coverageTp, coverageTp + coverageFp), recall: pct(coverageTp, coverageTp + coverageFn) },
  gapInference: { calls: gapCalls, correct: gapCorrect, accuracy: pct(gapCorrect, gapCalls) },
  latency: { p50: sorted[Math.floor((sorted.length - 1) / 2)] ?? null, p95: sorted[Math.floor((sorted.length - 1) * 0.95)] ?? null, n: sorted.length }
};
mkdirSync(join(root, "eval/results"), { recursive: true });
writeFileSync(join(root, `eval/results/${outName}.json`), JSON.stringify({ summary, rows }, null, 2));
writeFileSync(join(root, `eval/results/${outName}.md`), "# Tier-2 real-model pilot\n\n" + JSON.stringify(summary, null, 2) + "\n");
console.log(JSON.stringify(summary, null, 2));
