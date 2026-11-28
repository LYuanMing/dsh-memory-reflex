import { readFileSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const resultPath = resolve(root, process.argv[2] ?? "eval/results/selection-v2-retrieval-top5.json");
const dataset = resolve(root, process.env.EVAL_DATASET_DIR ?? join("eval", "snapshot-v2"));
const lines = (p) => readFileSync(p, "utf8").split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));

const facts = lines(join(dataset, "facts.jsonl"));
const tasks = lines(join(dataset, "tasks.jsonl"));
const payload = JSON.parse(readFileSync(resultPath, "utf8"));
const byFact = new Map(facts.map((f) => [f.id, f]));
const byTask = new Map((payload.results ?? []).map((r) => [r.id, r]));

const rows = [];
let sameTopic = 0;
let otherTopic = 0;
let noTopic = 0;
let parseZero = 0;
for (const task of tasks) {
  if (task.expectedDecision !== "inject") continue;
  const observed = byTask.get(task.id);
  if (!observed || observed.expectedInCandidates) continue;
  const expected = (task.expectedFacts ?? []).map((id) => byFact.get(id)).filter(Boolean);
  const sourceUris = [...new Set(expected.map((f) => f.sourceUri).filter(Boolean))];
  const returned = new Set(observed.topicUris ?? []);
  const hit = sourceUris.filter((uri) => returned.has(uri));
  if (hit.length) sameTopic++;
  else if (returned.size) otherTopic++;
  else noTopic++;
  if (observed.topicFacts === 0) parseZero++;
  rows.push({
    id: task.id,
    question: task.question,
    expected: expected.map((f) => ({ id: f.id, nativeId: f.nativeId, sourceUri: f.sourceUri })),
    returnedTopicUris: observed.topicUris ?? [],
    returnedTopicCount: observed.topics ?? 0,
    returnedFactCount: observed.topicFacts ?? 0,
    expectedTopicReturned: hit.length > 0
  });
}

const summary = {
  schemaVersion: 1,
  kind: "retrieval-miss-diagnosis-v1",
  result: relative(root, resultPath),
  tasks: payload.summary?.tasks ?? tasks.length,
  positives: payload.summary?.positives ?? null,
  misses: rows.length,
  sameTopic,
  otherTopic,
  noTopic,
  parseZero,
  conclusion: rows.length === otherTopic
    ? "all misses are topic-ranking misses: the expected fact's source topic was not in the returned set; none are read/parse failures"
    : "mixed: some expected source topics were returned but the fact was not parsed",
  rows
};
const output = join(root, "eval", "results", "retrieval-miss-diagnosis-top5.json");
writeFileSync(output, JSON.stringify(summary, null, 2) + "\n");
console.log(JSON.stringify({ output: relative(root, output), misses: rows.length, sameTopic, otherTopic, noTopic, parseZero }));
