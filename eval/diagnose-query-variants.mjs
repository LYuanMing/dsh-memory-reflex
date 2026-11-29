import { readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { createNeed } from "../core/need/model.mjs";
import { buildQuery } from "../core/need/query.mjs";
import { primaryEntity } from "../core/select/grounding.mjs";

const root = resolve(import.meta.dirname, "..");
const dataset = resolve(root, "eval", "snapshot-v2");
const lines = (p) => readFileSync(p, "utf8").split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
const tasks = lines(join(dataset, "tasks.jsonl"));
const facts = lines(join(dataset, "facts.jsonl"));
const manifest = JSON.parse(readFileSync(join(dataset, "manifest.json"), "utf8"));
const scope = manifest.scopeUri;
const byId = new Map(facts.map((f) => [f.id, f]));
const conf = JSON.parse(readFileSync(join(homedir(), ".openviking", "ovcli.conf"), "utf8"));
const base = process.env.OPENVIKING_BASE ?? "http://127.0.0.1:1934";
const headers = { Authorization: "Bearer " + (process.env.OPENVIKING_API_KEY || conf.api_key), "Content-Type": "application/json" };
const positive = tasks.filter((t) => t.expectedDecision === "inject");
const summary = (rows, key) => {
  const values = rows.map((r) => r[key]);
  const found = values.filter((v) => v != null);
  return {
    n: values.length, found: found.length,
    recallAt5: +(values.filter((v) => v != null && v <= 5).length / values.length).toFixed(4),
    mrr: +(found.reduce((n, v) => n + 1 / v, 0) / values.length).toFixed(4),
    meanRank: +(values.reduce((n, v) => n + (v ?? 99), 0) / values.length).toFixed(2)
  };
};
const variants = (task) => {
  const need = createNeed({ id: "n-" + task.id, kind: task.needKind, question: task.question, entities: task.entities ?? [],
    gap: { type: task.gapType, description: task.gapType }, blocking: true, step: 1, scopeUri: scope });
  const focus = primaryEntity(need) ?? (task.entities ?? [])[0] ?? "";
  return { raw: task.question, build: buildQuery(need), structured: [focus, task.gapType].filter(Boolean).join(" "), entity: focus };
};
const rows = [];
for (const task of positive) {
  const targetUris = [...new Set(task.expectedFacts.map((id) => byId.get(id)?.sourceUri).filter(Boolean))];
  const variantsForTask = variants(task);
  const measures = {};
  for (const [name, query] of Object.entries(variantsForTask)) {
    const response = await fetch(base + "/api/v1/search/find", { method: "POST", headers,
      body: JSON.stringify({ query, target_uri: scope, limit: 50 }) });
    if (!response.ok) { measures[name] = { error: response.status + " " + (await response.text()).slice(0, 160) }; continue; }
    const json = await response.json();
    const l2 = (json.result?.memories ?? []).filter((m) => m.level === 2);
    const position = l2.findIndex((m) => targetUris.includes(m.uri));
    const fifth = l2[4]?.score ?? null;
    measures[name] = {
      rank: position < 0 ? null : position + 1,
      score: position < 0 ? null : l2[position].score,
      marginToTop5: position < 0 || fifth == null ? null : +(l2[position].score - fifth).toFixed(6),
      top5: l2.slice(0, 5).map((m) => ({ uri: m.uri, score: m.score })),
      total: json.result?.total ?? 0
    };
  }
  rows.push({ id: task.id, question: task.question, gapType: task.gapType, targetUris, variants: variantsForTask, measures });
}
const summaries = {};
for (const name of ["raw", "build", "structured", "entity"]) {
  summaries[name] = summary(rows.map((r) => ({ rank: r.measures[name]?.rank ?? null })), "rank");
}
const output = { schemaVersion: 1, kind: "query-variants-topic-level", generatedAt: new Date().toISOString(), scope,
  variants: { raw: "evaluation question verbatim", build: "production buildQuery", structured: "focus + gap type", entity: "focus entity only" },
  summaries, rows };
writeFileSync(join(root, "eval", "results", "query-variants.json"), JSON.stringify(output, null, 2));
console.log(JSON.stringify({ summaries, misses: rows.filter((r) => (r.measures.build?.rank ?? 99) > 5).length }, null, 2));
