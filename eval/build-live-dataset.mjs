import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { createHash } from "node:crypto";
import { normalizeConfig } from "../core/config/schema.mjs";
import { OpenVikingClient } from "../core/retrieval/client.mjs";
import { RetrievalRouter } from "../core/retrieval/router.mjs";
import { filterEvalTopics } from "./lib/corpus-filter.mjs";

const root = resolve(import.meta.dirname, "..");
const outDir = process.env.EVAL_OUT_DIR ? resolve(root, process.env.EVAL_OUT_DIR) : join(root, "eval", "snapshot");
const project = process.env.EVAL_PROJECT ?? "openviking";
const config = normalizeConfig({
  mode: "active",
  scope: { project },
  retrieval: { route: "list", maxTopics: 30 },
  audit: { dir: "state/snapshot-audit" }
});
const client = new OpenVikingClient(config);
const router = new RetrievalRouter({ config, client });
const recall = await router.recall({ query: "", sessionId: "snapshot", needId: "snapshot" });
if (!recall.documents.length) throw new Error("no topics returned for " + config.scope.scopeUri);
const filtered = filterEvalTopics(recall.documents.map((doc) => ({ ...doc, uri: doc.item.uri })));
const documents = filtered.items;
const excludedTopics = filtered.excluded;

const facts = [];
for (const doc of documents) {
  for (const f of doc.parsed.facts) facts.push({ ...f, sourceUri: doc.item.uri, docRevision: doc.docRevision });
}
const byEntity = new Map();
for (const f of facts) for (const e of f.entities ?? []) if (!byEntity.has(e)) byEntity.set(e, f);

const unique = [...new Map(facts.map((f) => [f.id, f])).values()];
const positiveFacts = unique.filter((f) => (f.answersGap ?? []).length > 0).slice(0, 80);
const templates = {
  parameter: (e) => e + " 的取值或限制是什么？",
  condition: (e) => "在什么条件下 " + e + " 成立？",
  version: (e) => e + " 对应哪个版本？",
  step: (e) => e + " 的操作步骤是什么？",
  counterexample: (e) => e + " 有哪些反例或失败情形？",
  failure_cause: (e) => e + " 失败的原因是什么？",
  definition: (e) => e + " 是什么？"
};
const tasks = [];
for (const [i, f] of positiveFacts.entries()) {
  const rawGap = (f.answersGap ?? [])[0] ?? "definition";
  const gap = rawGap === "procedure"
    ? "step"
    : (["parameter", "condition", "version", "step", "counterexample", "failure_cause", "definition"].includes(rawGap) ? rawGap : "definition");
  const entity = (f.entities ?? [])[0] ?? f.nativeId ?? f.id;
  tasks.push({
    id: "R" + String(i + 1).padStart(3, "0"),
    needKind: gap === "counterexample" ? "counterevidence" : gap === "failure_cause" ? "recovery" : gap === "step" ? "procedure" : gap === "condition" || gap === "parameter" ? "constraint" : "knowledge",
    gapType: gap,
    question: (templates[gap] ?? templates.definition)(entity),
    entities: [entity],
    expectedDecision: "inject",
    expectedFacts: [f.id],
    sourceFact: f.nativeId ?? f.id,
    rationale: "real-snapshot machine pair: fact entity + declared gap"
  });
}
const negativeCount = Math.max(0, 100 - positiveFacts.length);
for (let i = 0; i < negativeCount; i++) {
  const entity = "ZZZ-UNKNOWN-" + (i + 1);
  tasks.push({
    id: "R" + String(positiveFacts.length + i + 1).padStart(3, "0"),
    needKind: "knowledge",
    gapType: "definition",
    question: entity + " 是什么？",
    entities: [entity],
    expectedDecision: "abstain",
    expectedFacts: [],
    sourceFact: null,
    rationale: "negative control: unknown entity must not inject"
  });
}

mkdirSync(outDir, { recursive: true });
const jsonl = (rows) => rows.map((r) => JSON.stringify(r)).join("\n") + "\n";
writeFileSync(join(outDir, "facts.jsonl"), jsonl(unique));
writeFileSync(join(outDir, "tasks.jsonl"), jsonl(tasks));
const sha = (v) => createHash("sha256").update(v).digest("hex");
const manifest = {
  schemaVersion: 1,
  kind: "real-snapshot-machine-labelled-v1",
  project,
  scopeUri: config.scope.scopeUri,
  generatedAt: new Date().toISOString(),
  topics: documents.map((d) => ({ uri: d.item.uri, docRevision: d.docRevision, facts: d.parsed.facts.length })),
  excludedEvalTopics: excludedTopics,
  facts: unique.length,
  tasks: tasks.length,
  positives: positiveFacts.length,
  negatives: negativeCount,
  factsSha256: sha(JSON.stringify(unique)),
  tasksSha256: sha(JSON.stringify(tasks)),
  limitation: "Facts are parsed from the live OpenViking scope; task labels are machine-generated from each fact's own entity/gap, not human-reviewed."
};
writeFileSync(join(outDir, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
console.log(JSON.stringify(manifest, null, 2));
