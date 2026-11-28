import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const source = process.env.TRACE_SOURCE ?? join(root, "eval", "traces", "real-runtime-20261128.json");
const factsPath = process.env.TRACE_FACTS ?? join(root, "eval", "snapshot-v2", "facts.jsonl");
const outDir = process.env.TRACE_OUT ?? join(root, "eval", "snapshot-traces");
const hash = (data) => createHash("sha256").update(data).digest("hex");
const lines = (text) => text.split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));

const trace = JSON.parse(readFileSync(source, "utf8"));
const factsText = readFileSync(factsPath, "utf8");
const facts = lines(factsText);
const byId = new Map(facts.map((fact) => [fact.id, fact]));
const tasks = [];

for (const item of trace.traces ?? []) {
  if (!item.id || !item.userMessage || !item.observed) throw new Error("trace missing id/userMessage/observed: " + item.id);
  for (const id of item.candidateIds ?? []) {
    if (!byId.has(id)) throw new Error(item.id + " candidate not in snapshot: " + id);
  }
  for (const id of item.observed.facts ?? []) {
    if (!byId.has(id)) throw new Error(item.id + " observed fact not in snapshot: " + id);
  }
  tasks.push({
    id: item.id,
    sessionId: item.sessionId,
    sourceEvidence: item.sourceEvidence ?? [],
    recordedAt: item.recordedAt ?? null,
    needKind: item.needKind,
    gapType: item.gapType,
    question: item.userMessage,
    entities: item.entities ?? [],
    candidateIds: item.candidateIds ?? [],
    context: item.context ?? {},
    observed: item.observed,
    labelStatus: item.labelStatus ?? "recorded-observation-not-gold",
    traceSource: "real-runtime-session"
  });
}

const tasksText = tasks.map((task) => JSON.stringify(task)).join("\n") + "\n";
const manifest = {
  schemaVersion: 1,
  kind: trace.kind,
  generatedAt: new Date().toISOString(),
  sourceTrace: source.slice(root.length + 1).replaceAll("\\", "/"),
  scopeUri: trace.scopeUri,
  limitation: trace.limitation,
  tasks: tasks.length,
  sessions: [...new Set(tasks.map((task) => task.sessionId))].length,
  realToolTraces: tasks.filter((task) => task.sourceEvidence.some((p) => p.includes("G01-G02-events"))).length,
  tasksSha256: hash(tasksText),
  factsSha256: hash(factsText),
  facts: facts.length
};
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, "facts.jsonl"), factsText);
writeFileSync(join(outDir, "tasks.jsonl"), tasksText);
writeFileSync(join(outDir, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
console.log(JSON.stringify(manifest, null, 2));
