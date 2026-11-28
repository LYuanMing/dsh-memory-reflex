import { readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, relative, resolve } from "node:path";
import { normalizeConfig } from "../core/config/schema.mjs";
import { createNeed } from "../core/need/model.mjs";
import { buildQuery } from "../core/need/query.mjs";
import { OpenVikingClient } from "../core/retrieval/client.mjs";
import { parseTopicsDocument, extractEntities } from "../core/facts/parser.mjs";
import { normalizeStatement, sha1 } from "../core/util/hash.mjs";
import { jaccardBigrams } from "../core/util/text.mjs";

const root = resolve(import.meta.dirname, "..");
const diagnosisPath = resolve(root, process.argv[2] ?? "eval/results/retrieval-miss-diagnosis-top5.json");
const dataset = resolve(root, process.env.EVAL_DATASET_DIR ?? join("eval", "snapshot-v2"));
const lines = (p) => readFileSync(p, "utf8").split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
const facts = lines(join(dataset, "facts.jsonl"));
const tasks = lines(join(dataset, "tasks.jsonl"));
const diagnosis = JSON.parse(readFileSync(diagnosisPath, "utf8"));
const byFact = new Map(facts.map((f) => [f.id, f]));
const byTask = new Map(tasks.map((t) => [t.id, t]));

function credential() {
  if (process.env.OPENVIKING_API_KEY) return process.env.OPENVIKING_API_KEY;
  try {
    const conf = JSON.parse(readFileSync(join(homedir(), ".openviking", "ovcli.conf"), "utf8"));
    return conf.api_key || "";
  } catch { return ""; }
}

const scope = "viking://user/admin/memories/topics/openviking/";
const config = normalizeConfig({
  mode: "active",
  scope: { project: "eval" },
  retrieval: { route: "find", maxTopics: 5 },
  openviking: { apiKey: credential(), timeoutMs: 15000 }
});
config.scope.scopeUri = scope;
const client = new OpenVikingClient(config, { redactor: null });

const rows = [];
for (const miss of diagnosis.rows ?? []) {
  const task = byTask.get(miss.id);
  if (!task) continue;
  const expected = (task.expectedFacts ?? []).map((id) => byFact.get(id)).filter(Boolean);
  const entities = Array.isArray(task.entities) && task.entities.length
    ? task.entities
    : extractEntities(task.question).slice(0, 8);
  const need = createNeed({
    id: "n-" + task.id, kind: task.needKind,
    question: task.question, entities,
    gap: { type: task.gapType, description: task.gapType },
    blocking: true, step: 1, scopeUri: scope
  });
  const payload = await client.find(buildQuery(need), {
    targetUri: scope, limit: 5, readContent: true, timeoutMs: 15000
  });
  const items = payload?.result?.memories ?? payload?.result?.items ?? payload?.data?.item ?? [];
  const candidates = [];
  for (const item of items) {
    const text = String(item?.content ?? item?.abstract ?? "");
    const doc = parseTopicsDocument(text, {
      uri: String(item.uri), docRevision: sha1(text), scopeUri: scope
    });
    candidates.push(...(doc.facts ?? []));
  }
  const checks = [];
  for (const exp of expected) {
    const es = normalizeStatement(exp.statement);
    let equivalent = null;
    let nativeCollision = null;
    for (const candidate of candidates) {
      const cs = normalizeStatement(candidate.statement);
      const sim = jaccardBigrams(es, cs);
      const sameText = es === cs;
      const contained = es.length > 8 && (cs.includes(es) || es.includes(cs));
      const isEquivalent = Boolean(sameText || contained || sim >= 0.8);
      if (isEquivalent && !equivalent) {
        equivalent = {
          id: candidate.id, nativeId: candidate.nativeId, sourceUri: candidate.sourceUri,
          statement: candidate.statement.slice(0, 200), sim: +sim.toFixed(3), sameText, contained
        };
      }
      if (!isEquivalent && candidate.nativeId === exp.nativeId && !nativeCollision) {
        nativeCollision = {
          id: candidate.id, nativeId: candidate.nativeId, sourceUri: candidate.sourceUri,
          statement: candidate.statement.slice(0, 200), sim: +sim.toFixed(3)
        };
      }
    }
    checks.push({
      expected: { id: exp.id, nativeId: exp.nativeId, sourceUri: exp.sourceUri, statement: exp.statement.slice(0, 200) },
      equivalent,
      nativeIdCollision: nativeCollision
    });
  }
  rows.push({ id: task.id, question: task.question, checks });
  await new Promise((r) => setTimeout(r, 50));
}

const withEquivalent = rows.filter((r) => r.checks.some((c) => c.equivalent)).length;
const withNativeCollision = rows.filter((r) => r.checks.some((c) => c.nativeIdCollision)).length;
const summary = {
  schemaVersion: 1,
  kind: "retrieval-equivalence-diagnosis-v1",
  diagnosis: relative(root, diagnosisPath),
  tasks: rows.length,
  withEquivalent,
  withNativeCollision,
  equivalenceRule: "normalized statement equality, containment, or bigram Jaccard >= 0.8",
  conclusion: withEquivalent === 0
    ? "no returned topic contained an equivalent statement for any expected fact; the 23 misses are true retrieval misses, not duplicate-topic labels"
    : "some expected facts have equivalent statements in returned topics; strict ID-level recall would undercount",
  rows
};
const output = join(root, "eval", "results", "retrieval-equivalence-top5.json");
writeFileSync(output, JSON.stringify(summary, null, 2) + "\n");
console.log(JSON.stringify({ output: relative(root, output), tasks: rows.length, withEquivalent, withNativeCollision }));
