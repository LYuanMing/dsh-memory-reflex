import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { normalizeConfig } from "../core/config/schema.mjs";
import { createNeed } from "../core/need/model.mjs";
import { buildQuery } from "../core/need/query.mjs";
import { extractEntities, extractQuestionEntities, parseTopicsDocument } from "../core/facts/parser.mjs";
import { FactGraph } from "../core/graph/index.mjs";
import { select } from "../core/select/pipeline.mjs";
import { OpenVikingClient } from "../core/retrieval/client.mjs";
import { isWithinScope } from "../core/security/scope.mjs";
import { sha1 } from "../core/util/hash.mjs";

const root = resolve(import.meta.dirname, "..");
const dataset = resolve(root, "eval", "snapshot-v2");
const scope = process.env.EVAL_CROSS_SCOPE ?? "viking://user/admin/memories/topics/sparklink-eval/";
const project = process.env.EVAL_CROSS_PROJECT ?? "sparklink-eval";
const maxTopics = Number(process.env.EVAL_CROSS_TOPICS ?? 5);
const resultName = process.env.EVAL_CROSS_RESULT ?? "cross-corpus-control";
const tasks = readFileSync(join(dataset, "tasks.jsonl"), "utf8").split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
const conf = (() => { try { return JSON.parse(readFileSync(join(homedir(), ".openviking", "ovcli.conf"), "utf8")); } catch { return {}; } })();
const config = normalizeConfig({
  mode: "active",
  scope: { project },
  retrieval: { route: "find", maxTopics },
  openviking: { apiKey: conf.api_key || "", timeoutMs: 15000 },
  audit: { dir: "state/eval-audit" }
});
config.scope.scopeUri = scope;
const client = new OpenVikingClient(config, { redactor: null });

let injected = 0;
const samples = [];
const reasons = {};
for (const task of tasks) {
  // Use the same entity extraction as the live pre-step, not the dataset label
  // (V2-P036 labels only "timeout", which makes the entity check vacuous).
  const entities = extractQuestionEntities ? extractQuestionEntities(task.question) : extractEntities(task.question).slice(0, 8);
  const need = createNeed({ id: "c-" + task.id, kind: task.needKind, question: task.question, entities, gap: { type: task.gapType, description: task.gapType }, blocking: true, step: 1, scopeUri: scope });
  let payload = null;
  try { payload = await client.find(buildQuery(need), { targetUri: scope, limit: maxTopics, readContent: true, timeoutMs: 15000 }); } catch { reasons.retrieval_error = (reasons.retrieval_error || 0) + 1; continue; }
  const raw = payload?.result?.memories ?? payload?.result?.items ?? [];
  const items = (Array.isArray(raw) ? raw : []).filter((it) => isWithinScope(String(it?.uri ?? ""), scope));
  const candidates = [];
  const seen = new Set();
  for (const item of items) {
    const text = String(item?.content ?? item?.abstract ?? "");
    const doc = parseTopicsDocument(text, { uri: String(item.uri), docRevision: sha1(text), scopeUri: scope });
    for (const fact of doc.facts ?? []) { if (!seen.has(fact.id)) { seen.add(fact.id); candidates.push(fact); } }
  }
  const graph = new FactGraph();
  for (const fact of candidates) graph.addFact(fact);
  const selection = select({ needs: [need], candidatesFor: () => candidates, graph, runtimeFacts: { platform: process.platform, scopeUri: scope, knownFactIds: new Set() }, config });
  if (selection.decision === "inject") {
    injected++;
    const chosen = selection.groups.flatMap((g) => g.facts);
    samples.push({ task: task.id, question: String(task.question).slice(0, 140), facts: chosen.slice(0, 3).map((f) => ({ id: f.nativeId ?? f.id, statement: String(f.statement).slice(0, 140) })) });
  } else {
    const reason = selection.abstained?.[0]?.reason ?? "unknown";
    reasons[reason] = (reasons[reason] || 0) + 1;
  }
}
const summary = {
  generatedAt: new Date().toISOString(),
  kind: "cross-corpus-negative-control",
  scope, project, maxTopics, tasks: tasks.length,
  note: "v2 questions are about the OpenViking/DSH memory plugin; the corpus is disjoint firmware/protocol knowledge. Entities come from the production extractor, not the dataset label. Every injection is a domain-shift false-positive candidate for manual inspection.",
  entitySource: "extractQuestionEntities",
  injected, abstained: reasons, samples
};
mkdirSync(join(root, "eval", "results"), { recursive: true });
const jsonPath = join(root, "eval", "results", resultName + ".json");
writeFileSync(jsonPath, JSON.stringify(summary, null, 2), "utf8");
console.log(JSON.stringify({ jsonPath, tasks: tasks.length, injected, abstained: reasons, samples: samples.length }, null, 1));
