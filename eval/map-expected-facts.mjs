import { readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { parseTopicsDocument } from "../core/facts/parser.mjs";
import { normalizeStatement, sha1 } from "../core/util/hash.mjs";
import { normalizeSpace } from "../core/util/text.mjs";

const root = resolve(import.meta.dirname, "..");
const dataset = resolve(root, "eval", "snapshot-v2");
const lines = (p) => readFileSync(p, "utf8").split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
const facts = lines(join(dataset, "facts.jsonl"));
const tasks = lines(join(dataset, "tasks.jsonl")).filter((t) => t.expectedDecision === "inject");
const byId = new Map(facts.map((f) => [f.id, f]));
const scope = JSON.parse(readFileSync(join(dataset, "manifest.json"), "utf8")).scopeUri;
const conf = JSON.parse(readFileSync(join(homedir(), ".openviking", "ovcli.conf"), "utf8"));
const headers = { Authorization: "Bearer " + (process.env.OPENVIKING_API_KEY || conf.api_key) };
const base = process.env.OPENVIKING_BASE ?? "http://127.0.0.1:1934";
const uris = [...new Set(tasks.flatMap((t) => t.expectedFacts.map((id) => byId.get(id)?.sourceUri)).filter(Boolean))];
const docs = new Map();
for (const uri of uris) {
  const response = await fetch(base + "/api/v1/content/read?uri=" + encodeURIComponent(uri), { headers });
  const json = await response.json();
  const text = typeof json.result === "string" ? json.result : json.result?.content ?? "";
  docs.set(uri, parseTopicsDocument(text, { uri, docRevision: sha1(text), scopeUri: scope }));
}
const rows = tasks.map((task) => {
  const expected = task.expectedFacts.map((id) => byId.get(id)).filter(Boolean);
  const mapped = expected.map((fact) => {
    const doc = docs.get(fact.sourceUri);
    const target = normalizeStatement(fact.statement);
    const candidates = doc?.facts ?? [];
    const exact = candidates.find((f) => normalizeStatement(f.statement) === target);
    if (exact) return { oldId: fact.id, newId: exact.id, status: exact.id === fact.id ? "same_id" : "remapped", nativeId: exact.nativeId };
    const contained = candidates.find((f) => normalizeStatement(f.statement).includes(target) || target.includes(normalizeStatement(f.statement)));
    if (contained) return { oldId: fact.id, newId: contained.id, status: contained.id === fact.id ? "same_id_contained" : "remapped_contained", nativeId: contained.nativeId };
    return { oldId: fact.id, newId: null, status: "missing" };
  });
  return { id: task.id, expected, mapped };
});
const counts = {};
for (const row of rows) for (const m of row.mapped) counts[m.status] = (counts[m.status] ?? 0) + 1;
writeFileSync(join(root, "eval", "results", "expected-fact-map.json"), JSON.stringify({ generatedAt: new Date().toISOString(), counts, rows }, null, 2));
console.log(JSON.stringify(counts, null, 2));
