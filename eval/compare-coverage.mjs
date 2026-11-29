import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { normalizeConfig } from "../core/config/schema.mjs";
import { createNeed } from "../core/need/model.mjs";
import { FactGraph } from "../core/graph/index.mjs";
import { select } from "../core/select/pipeline.mjs";
import { OpenVikingClient } from "../core/retrieval/client.mjs";
import { parseTopicsDocument, extractEntities } from "../core/facts/parser.mjs";
import { buildQuery } from "../core/need/query.mjs";
import { isWithinScope } from "../core/security/scope.mjs";
import { sha1 } from "../core/util/hash.mjs";

// Coverage Comparative Evaluation (m09221): the same cognitive need, context,
// candidate pool and budget are judged by inferred / strict / tier2 without
// injecting anything. Disagreements are exported for human review; until that
// review happens the gate input stays "pending-review".
const root = resolve(import.meta.dirname, "..");
const dataset = resolve(root, process.env.EVAL_DATASET_DIR ?? join("eval", "snapshot-v2"));
const maxTopics = Number(process.env.EVAL_MAX_TOPICS ?? 5);
const outName = process.env.EVAL_RESULT_NAME ?? "coverage-comparison-raw";
const lines = (p) => readFileSync(p, "utf8").split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
const tasks = lines(join(dataset, "tasks.jsonl"));
let manifest = null;
try { manifest = JSON.parse(readFileSync(join(dataset, "manifest.json"), "utf8")); } catch { /* optional */ }
const scope = manifest?.scopeUri ?? "viking://user/admin/memories/topics/openviking/";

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
  const s = select({
    needs: [need], candidatesFor: () => candidates, graph,
    runtimeFacts: { platform: process.platform, scopeUri: scope, knownFactIds: new Set() },
    config
  });
  const selected = [...new Set(s.groups.flatMap((g) => g.facts.map((f) => f.id)))];
  return { decision: s.decision === "inject" ? "inject" : "abstain", selected, tokens: s.groups.reduce((n, g) => n + Number(g.score?.tokens ?? 0), 0) };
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
  try {
    const payload = await client.find(buildQuery(need), { targetUri: scope, limit: maxTopics, readContent: true, timeoutMs: 15000 });
    const seen = new Set();
    for (const item of listItems(payload).filter((it) => isWithinScope(String(it?.uri ?? ""), scope))) {
      const text = String(item?.content ?? item?.abstract ?? "");
      const doc = parseTopicsDocument(text, { uri: String(item.uri), docRevision: sha1(text), scopeUri: scope });
      for (const fact of doc.facts ?? []) if (!seen.has(fact.id)) { seen.add(fact.id); candidates.push(fact); }
    }
  } catch { errors++; }
  const inferred = judge(task, structuredClone(candidates), "inferred");
  const strict = judge(task, structuredClone(candidates), "strict");
  const sameDecision = inferred.decision === strict.decision;
  const sameFacts = inferred.selected.length === strict.selected.length && inferred.selected.every((id) => strict.selected.includes(id));
  const candidateSample = candidates.slice(0, 8).map((fact) => ({
    id: fact.id,
    statement: fact.statement,
    evidenceLevel: fact.evidenceLevel ?? null,
    conditions: fact.conditions ?? []
  }));
  rows.push({
    id: task.id, labelSource: task.labelSource ?? null, candidates: candidates.length, candidateSample,
    expectedDecision: task.expectedDecision,
    inferred, strict, tier2: { decision: "unavailable", selected: [], tokens: 0, reason: "tier2 disabled (no model endpoint in this run)" },
    disagree: !(sameDecision && sameFacts)
  });
  if ((index + 1) % 20 === 0) console.error("progress", index + 1, "/", tasks.length);
}

const disagreements = rows.filter((r) => r.disagree);
const summary = {
  schemaVersion: 1,
  kind: "coverage-comparison-v1",
  dataset: join(dataset, "tasks.jsonl").replaceAll("\\", "/").split("/eval/").pop(),
  retrieval: { route: "find", scope, maxTopics, readContent: true, errors },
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
  tier2: { evaluated: false, reason: "tier2 stays disabled; no model endpoint was used in this run" },
  rows
};
const outDir = resolve(root, "eval/results");
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, outName + ".json"), JSON.stringify(summary, null, 2) + "\n");

// Gate input: deliberately not "reviewed" - only a human assessment can flip it.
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
  notes: "Generated by eval/compare-coverage.mjs. status stays pending-review until a human reviews the sampled comparisons; with zero disagreements the gate requires at least 30 reviewed samples."
};
mkdirSync(resolve(root, "eval/review"), { recursive: true });
writeFileSync(join(root, "eval/review/coverage-comparison.json"), JSON.stringify(gate, null, 2) + "\n");
writeFileSync(join(root, "eval/review/coverage-disagreements.json"), JSON.stringify({ generatedAt: new Date().toISOString(), rows: disagreements }, null, 2) + "\n");
console.log(JSON.stringify({ samples: summary.samples, disagreements: summary.disagreements, counts: summary.counts, errors }));
