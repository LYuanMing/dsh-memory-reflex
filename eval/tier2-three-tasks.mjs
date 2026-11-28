import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { SemanticAssessor } from "../core/select/semantic.mjs";
import { makeConfig } from "../test/helpers.mjs";

const root = resolve(import.meta.dirname, "..");
const endpoint = process.env.TIER2_ENDPOINT ?? "http://127.0.0.1:11434/api/chat";
const model = process.env.TIER2_MODEL ?? "qwen3.5:4b";
const limit = Number(process.env.TIER2_LIMIT ?? 10);
const timeoutMs = Number(process.env.TIER2_TIMEOUT_MS ?? 60000);

const tasks = readFileSync(join(root, "eval/snapshot-v2/tasks.jsonl"), "utf8").split(/\r?\n/).filter(Boolean).map(JSON.parse);
const facts = new Map();
for (const line of readFileSync(join(root, "eval/snapshot-v2/facts.jsonl"), "utf8").split(/\r?\n/).filter(Boolean)) {
  const f = JSON.parse(line); facts.set(f.id, f);
}
const positives = tasks.filter((t) => t.expectedDecision === "inject" && (t.expectedFacts?.length ?? 0) > 0);
const negatives = tasks.filter((t) => t.expectedDecision === "abstain");
const picked = [...positives.slice(0, Math.ceil(limit / 2)), ...negatives.slice(0, Math.floor(limit / 2))];

const config = makeConfig({ tier2: { enabled: true, apiStyle: "ollama", endpoint, model, apiKeyEnv: "" } });
config.budgets.tier2TimeoutMs = timeoutMs;
const assessor = new SemanticAssessor(config, { fetchImpl: globalThis.fetch });

function frameFor(task) {
  return {
    taskId: "eval-" + task.id,
    contextEpoch: 0,
    decisionKey: "eval-" + task.id,
    objective: task.context?.taskSummary ?? task.question,
    observation: [{ kind: "user-message", summary: task.context?.taskSummary ?? task.question, atStep: 1 }],
    pendingDecision: null,
    decisionConfidence: 0.1,
    knownKnowledge: [],
    requiredKnowledge: [],
    missingKnowledge: [],
    entities: (task.entities ?? []).map((value) => ({ value, known: false })),
    constraints: [],
    status: "unknown"
  };
}

function needFor(task) {
  return {
    id: "eval-" + task.id,
    kind: task.needKind,
    question: task.question,
    entities: task.entities ?? [],
    gap: { type: task.gapType },
    structure: { focus: task.entities?.[0] ?? null, requiredAttribute: task.gapType }
  };
}

const latencies = [];
const rows = [];
let gapCorrect = 0, focusCorrect = 0, decisionOk = 0, missingOk = 0;
let coverTp = 0, coverTn = 0, coverFp = 0, coverFn = 0, coverUnknown = 0;
let selectedHit = 0, selectedTotal = 0;

for (const task of picked) {
  const frame = frameFor(task);
  const need = needFor(task);
  const expectedCover = task.expectedDecision === "inject";
  const factId = expectedCover ? task.expectedFacts[0] : task.sourceFact;
  const fact = facts.get(factId);
  if (!fact) { rows.push({ id: task.id, skipped: "missing_fact", factId }); continue; }
  const candidateFacts = (task.candidateIds ?? [factId]).map((id) => facts.get(id)).filter(Boolean);

  const t0 = Date.now();
  const decision = await assessor.understandDecision({ frame });
  const t1 = Date.now();
  const refine = await assessor.refineNeed({ need, frame });
  const t2 = Date.now();
  const set = await assessor.assessFactSet({ need, facts: candidateFacts });
  const t3 = Date.now();
  latencies.push(t1 - t0, t2 - t1, t3 - t2);

  if (decision.ok && typeof decision.pendingDecision === "string" && decision.pendingDecision.trim()) decisionOk++;
  if (decision.ok && Array.isArray(decision.missingKnowledge) && decision.missingKnowledge.length) missingOk++;
  if (refine.ok && refine.gapType === task.gapType) gapCorrect++;
  if (refine.ok) {
    const returned = String(refine.focus ?? "").toLowerCase();
    const expected = (task.entities ?? []).map((e) => String(e).toLowerCase());
    if (returned && expected.some((e) => returned.includes(e) || e.includes(returned))) focusCorrect++;
  }
  if (set.ok) {
    if (set.covered === expectedCover) { if (expectedCover) coverTp++; else coverTn++; }
    else if (expectedCover) coverFn++; else coverFp++;
    const expectedIds = new Set([...(task.expectedFacts ?? []), ...(task.acceptableFactIds ?? [])]);
    selectedTotal++;
    if ((set.selectedFactIds ?? []).some((id) => expectedIds.has(id))) selectedHit++;
  } else coverUnknown++;

  rows.push({
    id: task.id, expected: expectedCover, gapType: task.gapType, entities: task.entities,
    question: task.question,
    decision: { ok: decision.ok, pendingDecision: decision.pendingDecision ?? null, status: decision.status ?? null, missing: decision.missingKnowledge?.length ?? 0, reason: decision.reason ?? null },
    refine: { ok: refine.ok, focus: refine.focus ?? null, gapType: refine.gapType ?? null, confidence: refine.confidence ?? null, reason: refine.reason ?? null },
    factSet: { ok: set.ok, covered: set.covered ?? null, selectedFactIds: set.selectedFactIds ?? [], confidence: set.confidence ?? null, reason: set.reason ?? null },
    candidateIds: candidateFacts.map((f) => f.id),
    latency: { decision: t1 - t0, refine: t2 - t1, set: t3 - t2 }
  });
  console.error("task done", task.id, JSON.stringify({ decision: decision.ok, refine: refine.ok, set: set.ok }));
}

const pct = (n, d) => d ? Number((n / d).toFixed(4)) : null;
const sorted = [...latencies].sort((a, b) => a - b);
const summary = {
  generatedAt: new Date().toISOString(), kind: "tier2-three-task-pilot",
  endpoint, model, limit, timeoutMs,
  tasks: rows.length,
  decisionUnderstanding: { producedPending: decisionOk, producedMissing: missingOk, rate: pct(decisionOk, rows.length) },
  needRefinement: { gapCorrect: pct(gapCorrect, rows.length), focusCorrect: pct(focusCorrect, rows.length) },
  factSet: { tp: coverTp, tn: coverTn, fp: coverFp, fn: coverFn, unknown: coverUnknown, accuracy: pct(coverTp + coverTn, coverTp + coverTn + coverFp + coverFn), selectedExpected: pct(selectedHit, selectedTotal) },
  latency: { p50: sorted[Math.floor((sorted.length - 1) / 2)] ?? null, p95: sorted[Math.floor((sorted.length - 1) * 0.95)] ?? null, n: sorted.length },
  note: "20/10 tasks from verified-anchored-v2; labels are external_llm/assistant, not human_review; no Task Success"
};
mkdirSync(join(root, "eval", "results"), { recursive: true });
const out = "tier2-three-tasks-20261129";
writeFileSync(join(root, "eval", "results", out + ".json"), JSON.stringify({ summary, rows }, null, 2));
writeFileSync(join(root, "eval", "results", out + ".md"), "# Tier-2 three-task pilot\n\n" + JSON.stringify(summary, null, 2) + "\n");
console.log(JSON.stringify(summary, null, 2));
