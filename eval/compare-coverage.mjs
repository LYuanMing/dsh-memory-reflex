import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { normalizeConfig } from "../core/config/schema.mjs";
import { createNeed } from "../core/need/model.mjs";
import { FactGraph } from "../core/graph/index.mjs";
import { select } from "../core/select/pipeline.mjs";
import { assessGapCoverage } from "../core/select/necessity.mjs";
import { OpenVikingClient } from "../core/retrieval/client.mjs";
import { parseTopicsDocument, extractEntities } from "../core/facts/parser.mjs";
import { buildQuery } from "../core/need/query.mjs";
import { isWithinScope } from "../core/security/scope.mjs";
import { sha1 } from "../core/util/hash.mjs";
import { filterEvalTopics, evalTopicPatterns } from "./lib/corpus-filter.mjs";
import { corpusFingerprint } from "./lib/corpus-digest.mjs";

// Coverage Comparative Evaluation (m09221): the same cognitive need, context,
// candidate pool and budget are judged by inferred / strict / tier2 without
// injecting anything. This script also captures, for the 40 sampled review
// cases, the FULL candidate pool, selected facts, selection reasons and gate
// diagnostics. It never changes thresholds or the selection algorithm.
const root = resolve(import.meta.dirname, "..");
const dataset = resolve(root, process.env.EVAL_DATASET_DIR ?? join("eval", "snapshot-v2"));
const maxTopics = Number(process.env.EVAL_MAX_TOPICS ?? 5);
const excludeEvalTopics = process.env.EVAL_EXCLUDE_EVAL_TOPICS !== "0";
const fetchLimit = maxTopics + (excludeEvalTopics ? 8 : 0);
const outName = process.env.EVAL_RESULT_NAME ?? "coverage-comparison-raw";
const reviewTarget = Number(process.env.COVERAGE_REVIEW_TARGET ?? 40);
const lines = (p) => readFileSync(p, "utf8").split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
const tasks = lines(join(dataset, "tasks.jsonl"));
let manifest = null;
try { manifest = JSON.parse(readFileSync(join(dataset, "manifest.json"), "utf8")); } catch { /* optional */ }
const scope = manifest?.scopeUri ?? "viking://user/admin/memories/topics/openviking/";

const PRIORITY_ABSTAIN_IDS = ["V2-P022", "V2-P025", "V2-P029", "V2-P037", "V2-P040", "V2-P045", "V2-P052", "V2-P057"];
const SPECIAL_CHECK_IDS = ["V2-P030", "V2-P031", "V2-P035", "V2-P047", "V2-P036"];

function credential() {
  if (process.env.OPENVIKING_API_KEY) return process.env.OPENVIKING_API_KEY;
  try { return JSON.parse(readFileSync(join(homedir(), ".openviking", "ovcli.conf"), "utf8")).api_key || ""; } catch { return ""; }
}

const baseConfig = normalizeConfig({
  mode: "active",
  scope: { project: "eval" },
  retrieval: { route: "find", maxTopics },
  select: { coverageMode: "inferred" },
  openviking: { apiKey: credential(), timeoutMs: 15000 },
  audit: { dir: "state/eval-coverage" }
});
baseConfig.scope.scopeUri = scope;
const client = new OpenVikingClient(baseConfig, { redactor: null });
const listItems = (payload) => {
  const raw = payload?.result?.memories ?? payload?.result?.items ?? payload?.data?.item ?? payload?.items ?? [];
  return Array.isArray(raw) ? raw : [];
};

function factView(fact) {
  return {
    id: fact.id,
    nativeId: fact.nativeId ?? null,
    statement: fact.statement ?? "",
    evidenceLevel: fact.evidenceLevel ?? null,
    evidenceLevels: fact.evidenceLevels ?? [],
    evidenceStatus: fact.evidenceStatus ?? null,
    assertionType: fact.assertionType ?? null,
    conditions: fact.conditions ?? [],
    exceptions: fact.exceptions ?? [],
    sourceUri: fact.sourceUri ?? fact.uri ?? null,
    scopeUri: fact.scopeUri ?? null,
    revision: fact.revision ?? null,
    docRevision: fact.docRevision ?? null,
    span: fact.span ?? null,
    negation: Boolean(fact.negation),
    hedge: Boolean(fact.hedge),
    tags: fact.tags ?? [],
    answersGap: fact.answersGap ?? [],
    entities: fact.entities ?? [],
    lifecycleStatus: "unknown_not_recorded",
    lifecycleEvidence: "fact 未记录 lifecycle 字段；仅能从 tags/revision/docRevision 复核"
  };
}

function poolFact(fact) {
  return {
    id: fact.id,
    nativeId: fact.nativeId ?? undefined,
    statement: fact.statement ?? "",
    sourceUri: fact.sourceUri ?? fact.uri ?? undefined,
    evidenceLevel: fact.evidenceLevel ?? undefined,
    conditions: fact.conditions?.length ? fact.conditions : undefined,
    revision: fact.revision ?? undefined,
    answersGap: fact.answersGap?.length ? fact.answersGap : undefined,
    tags: fact.tags?.length ? fact.tags : undefined,
    negation: fact.negation ? true : undefined,
    hedge: fact.hedge ? true : undefined,
    assertionType: fact.assertionType ?? undefined
  };
}

function summarizeGate(gate) {
  const rejections = {};
  for (const r of gate.rejected ?? []) rejections[r.reason ?? "unknown"] = (rejections[r.reason ?? "unknown"] ?? 0) + 1;
  return {
    ok: Boolean(gate.ok),
    maxConfidence: gate.maxConfidence ?? 0,
    covered: (gate.covered ?? []).slice(0, 10).map((c) => ({ id: c.fact.id, statement: c.fact.statement, confidence: c.confidence, method: c.method })),
    coveredCount: (gate.covered ?? []).length,
    rejectedCount: (gate.rejected ?? []).length,
    rejectionReasons: rejections,
    rejectedSample: (gate.rejected ?? []).slice(0, 10).map((r) => ({ id: r.fact.id, statement: r.fact.statement, reason: r.reason, method: r.method, confidence: r.confidence, grounding: r.grounding ?? null }))
  };
}

function judge(task, candidates, mode) {
  const config = structuredClone(baseConfig);
  config.select.coverageMode = mode;
  const graph = new FactGraph();
  for (const f of candidates) graph.addFact(f);
  const entities = Array.isArray(task.entities) && task.entities.length ? task.entities : extractEntities(task.question).slice(0, 8);
  const need = createNeed({
    id: "n-" + task.id, kind: task.needKind, question: task.question, entities,
    gap: { type: task.gapType, description: task.gapType },
    blocking: true, step: 1, scopeUri: scope
  });
  const gate = assessGapCoverage({ need, facts: candidates, config });
  const s = select({
    needs: [need], candidatesFor: () => candidates, graph,
    runtimeFacts: { platform: process.platform, scopeUri: scope, knownFactIds: new Set() },
    config
  });
  const selectedFactObjects = [];
  const seen = new Set();
  for (const group of s.groups ?? []) {
    for (const fact of group.facts ?? []) {
      if (seen.has(fact.id)) continue;
      seen.add(fact.id);
      selectedFactObjects.push(factView(fact));
    }
  }
  const first = s.abstained?.[0] ?? null;
  return {
    decision: s.decision === "inject" ? "inject" : "abstain",
    selected: [...new Set((s.groups ?? []).flatMap((g) => (g.facts ?? []).map((f) => f.id)))],
    selectedFacts: selectedFactObjects,
    tokens: (s.groups ?? []).reduce((n, g) => n + Number(g.score?.tokens ?? 0), 0),
    reason: s.decision === "inject" ? { code: "selected_group", detail: "necessity gate + group selection + budget packing" }
      : { code: first?.reason ?? "no_feasible_group", detail: first?.missing ? "missing dependencies" : "selection stopped before injection" },
    gate: summarizeGate(gate),
    groups: (s.groups ?? []).map((g) => ({ factIds: (g.facts ?? []).map((f) => f.id), score: g.score ?? null })),
    abstained: (s.abstained ?? []).slice(0, 5),
    rejectedGroups: (s.rejected ?? []).slice(0, 5).map((g) => ({ reason: g.reason ?? null, factIds: (g.facts ?? []).map((f) => f.id), score: g.score ?? null }))
  };
}

function reviewChecks(id) {
  const checks = [];
  if (PRIORITY_ABSTAIN_IDS.includes(id)) checks.push({ code: "priority_abstention", prompt: "重点判断：当前弃权是候选检索遗漏、选择遗漏，还是正确弃权？" });
  if (id === "V2-P030" || id === "V2-P031") checks.push({ code: "entity_attribute_separation", prompt: "P030 captureMaxLength 与 P031 captureToolMaxChars 是同一实体的不同属性；检查是否把另一属性的值当成答案。" });
  if (id === "V2-P035" || id === "V2-P047") checks.push({ code: "entity_attribute_separation", prompt: "P035 Ollama max_concurrent 与 P047 embedding max_concurrent 是同名字段、不同实体；检查实体/属性是否错配。" });
  if (id === "V2-P036") checks.push({ code: "temporal_validity", prompt: "P036 问 Ollama timeout；检查选中事实是否为旧值/过时版本，并给出时效性判断。" });
  return checks;
}

function selectReviewIds(rows) {
  const byId = new Map(rows.map((r) => [r.id, r]));
  const chosen = [];
  const add = (id) => { if (!chosen.includes(id) && byId.has(id)) chosen.push(id); };
  for (const id of [...PRIORITY_ABSTAIN_IDS, ...SPECIAL_CHECK_IDS]) add(id);
  for (const row of rows) if (row.inferred.decision === "inject") add(row.id);
  const abstains = rows.filter((r) => r.inferred.decision !== "inject");
  const remaining = Math.max(0, reviewTarget - chosen.length);
  if (remaining > 0 && abstains.length) {
    const step = Math.max(1, Math.floor(abstains.length / remaining));
    for (let i = 0; i < abstains.length && chosen.length < reviewTarget; i += step) add(abstains[i].id);
    for (const row of abstains) { if (chosen.length >= reviewTarget) break; add(row.id); }
  }
  return chosen.map((id) => byId.get(id)).filter(Boolean).slice(0, reviewTarget);
}

const rows = [];
let errors = 0;
for (const [index, task] of tasks.entries()) {
  const entities = Array.isArray(task.entities) && task.entities.length ? task.entities : extractEntities(task.question).slice(0, 8);
  const need = createNeed({
    id: "n-" + task.id, kind: task.needKind, question: task.question, entities,
    gap: { type: task.gapType, description: task.gapType }, blocking: true, step: 1, scopeUri: scope
  });
  let candidates = [];
  const topicUris = [];
  const excludedTopicUris = [];
  let fetchedTopicCount = 0;
  let retrievalError = null;
  const query = buildQuery(need);
  try {
    const payload = await client.find(query, { targetUri: scope, limit: fetchLimit, readContent: true, timeoutMs: 15000 });
    const inScope = listItems(payload).filter((it) => isWithinScope(String(it?.uri ?? ""), scope));
    fetchedTopicCount = inScope.length;
    const filtered = excludeEvalTopics ? filterEvalTopics(inScope) : { items: inScope, excluded: [] };
    excludedTopicUris.push(...filtered.excluded);
    const seen = new Set();
    for (const item of filtered.items.slice(0, maxTopics)) {
      topicUris.push(String(item.uri));
      const text = String(item?.content ?? item?.abstract ?? "");
      const doc = parseTopicsDocument(text, { uri: String(item.uri), docRevision: sha1(text), scopeUri: scope });
      for (const fact of doc.facts ?? []) if (!seen.has(fact.id)) { seen.add(fact.id); candidates.push(fact); }
    }
  } catch (error) { errors++; retrievalError = String(error?.message ?? error); }
  const inferred = judge(task, structuredClone(candidates), "inferred");
  const strict = judge(task, structuredClone(candidates), "strict");
  const sameDecision = inferred.decision === strict.decision;
  const sameFacts = inferred.selected.length === strict.selected.length && inferred.selected.every((id) => strict.selected.includes(id));
  const candidateSample = candidates.slice(0, 8).map(factView);
  const taskContext = task.context && typeof task.context === "object" ? {
    taskSummary: task.context.taskSummary ?? task.question,
    recentTools: task.context.recentTools ?? [],
    lastError: task.context.lastError ?? null,
    knownFactIds: task.context.knownFactIds ?? [],
    nextDecision: task.context.nextDecision ?? null
  } : { taskSummary: task.question, recentTools: [], lastError: null, knownFactIds: [], nextDecision: null };
  const knownFacts = (taskContext.knownFactIds ?? []).map((id) => candidates.find((f) => f.id === id)).filter(Boolean).map(factView);
  const row = {
    id: task.id, labelSource: task.labelSource ?? null, candidates: candidates.length, candidateSample,
    expectedDecision: task.expectedDecision,
    task: { question: task.question, needKind: task.needKind, gapType: task.gapType, entities, context: taskContext, knownFacts },
    retrieval: { query, route: "find", scope, maxTopics, fetchLimit, fetchedTopicCount, excludeEvalTopics, excludedTopicUris, topicUris, error: retrievalError },
    inferred, strict,
    tier2: { decision: "unavailable", selected: [], tokens: 0, participated: false, reason: "no model endpoint; Tier2 did not participate in this comparison" },
    disagree: !(sameDecision && sameFacts)
  };
  Object.defineProperty(row, "_pool", { value: candidates, enumerable: false });
  rows.push(row);
  if ((index + 1) % 20 === 0) console.error("progress", index + 1, "/", tasks.length);
}

const reviewRows = selectReviewIds(rows);
for (const row of reviewRows) {
  row.review = { checks: reviewChecks(row.id), candidatePool: (row._pool ?? []).map(poolFact) };
}

const corpus = { scope, ...corpusFingerprint(rows) };
const corpusDigest = corpus.digest;
const disagreements = rows.filter((r) => r.disagree);
const summary = {
  schemaVersion: 2,
  kind: "coverage-comparison-v2",
  dataset: join(dataset, "tasks.jsonl").replaceAll("\\", "/").split("/eval/").pop(),
  retrieval: { route: "find", scope, maxTopics, fetchLimit, readContent: true, excludeEvalTopics, topicPatterns: evalTopicPatterns().map((r) => String(r)), errors, corpus },
  modes: ["inferred", "strict", "tier2"],
  samples: rows.length,
  disagreements: disagreements.length,
  counts: {
    inferredInject: rows.filter((r) => r.inferred.decision === "inject").length,
    strictInject: rows.filter((r) => r.strict.decision === "inject").length,
    bothInject: rows.filter((r) => r.inferred.decision === "inject" && r.strict.decision === "inject").length,
    onlyInferred: rows.filter((r) => r.inferred.decision === "inject" && r.strict.decision === "abstain").length,
    onlyStrict: rows.filter((r) => r.inferred.decision === "abstain" && r.strict.decision === "inject").length
  },
  tier2: { evaluated: false, participated: false, reason: "Tier2 stays disabled; no model endpoint was used, so it did not participate in the comparison." },
  review: { target: reviewTarget, ids: reviewRows.map((r) => r.id), priorityIds: PRIORITY_ABSTAIN_IDS, specialIds: SPECIAL_CHECK_IDS, fullPoolCaptured: reviewRows.every((r) => (r.review?.candidatePool?.length ?? 0) > 0) },
  rows
};
const outDir = resolve(root, "eval/results");
mkdirSync(outDir, { recursive: true });
const rawPath = join(outDir, outName + ".json");
writeFileSync(rawPath, JSON.stringify(summary, null, 2) + "\n");
const rawSha256 = createHash("sha256").update(readFileSync(rawPath)).digest("hex");

const gate = {
  schemaVersion: 1,
  status: "pending-review",
  labelSource: null,
  reviewer: null,
  samples: summary.samples,
  disagreementsReviewed: 0,
  samplesReviewed: 0,
  modes: summary.modes,
  disagreements: disagreements.length,
  counts: summary.counts,
  rawSha256,
  corpusDigest,
  notes: "Generated by eval/compare-coverage.mjs. status stays pending-review until a human reviews the sampled comparisons; with zero disagreements the gate requires at least 30 reviewed samples; with disagreements it requires min(10, disagreements). The corpus digest freezes the reviewed knowledge snapshot."
};
mkdirSync(resolve(root, "eval/review"), { recursive: true });
writeFileSync(join(root, "eval/review/coverage-comparison.json"), JSON.stringify(gate, null, 2) + "\n");
writeFileSync(join(root, "eval/review/coverage-disagreements.json"), JSON.stringify({ generatedAt: new Date().toISOString(), rows: disagreements }, null, 2) + "\n");
console.log(JSON.stringify({ samples: summary.samples, disagreements: summary.disagreements, counts: summary.counts, errors, reviewIds: summary.review.ids, fullPoolCaptured: summary.review.fullPoolCaptured }));
