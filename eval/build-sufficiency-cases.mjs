import { createHash } from "node:crypto";
import { readFileSync, readdirSync, writeFileSync, mkdirSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { parseTopicsDocument } from "../core/facts/parser.mjs";
import { parseRelations } from "../core/graph/index.mjs";
import { extractQuestionEntities } from "../core/facts/parser.mjs";

const root = resolve(import.meta.dirname, "..");
const topicsDir = process.env.TOPICS_DIR ?? "D:/OpenVikingData/viking/default/user/admin/memories/topics";
const scope = "viking://user/admin/memories/topics/";
const out = resolve(root, process.env.SUFFICIENCY_OUT ?? "eval/sufficiency-cases.json");

function walk(dir, acc = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) walk(p, acc);
    else if (entry.name.endsWith(".md") && !entry.name.startsWith(".")) acc.push(p);
  }
  return acc;
}

function queryFor(statement) {
  const cleaned = String(statement)
    .replace(/[（(]\s*见\s*F\d{3}(?:[–\-~至]F?\d{3})?[^）)]*[）)]/g, "")
    .replace(/\s*见\s*F\d{3}(?:[–\-~至]F?\d{3})?/g, "")
    .replace(/来源不可用/g, "")
    .replace(/\s+/g, " ")
    .trim();
  const entities = extractQuestionEntities(cleaned).slice(0, 2);
  const entityQuery = entities.length ? `${entities.join(" ")} 的依据是什么？` : null;
  const clause = cleaned.split(/[。；;]/)[0].slice(0, 80);
  return { claim: `${clause}的依据是什么？`, entity: entityQuery };
}

const docs = [];
for (const file of walk(topicsDir)) {
  const rel = relative(topicsDir, file).replace(/\\/g, "/");
  const text = readFileSync(file, "utf8");
  const uri = scope + rel;
  const parsed = parseTopicsDocument(text, {
    uri,
    docRevision: createHash("sha1").update(text).digest("hex"),
    scopeUri: scope
  });
  if (!parsed.facts.length) continue;
  docs.push({ rel, uri, text, facts: parsed.facts });
}

const cases = [];
for (const doc of docs) {
  const byNative = new Map(doc.facts.map((f) => [f.nativeId, f]));
  for (const seed of doc.facts) {
    const parsed = parseRelations(seed.statement);
    const evidence = (parsed.requires ?? [])
      .filter((r) => r.kind === "supporting_evidence")
      .map((r) => byNative.get(r.id))
      .filter(Boolean);
    if (!evidence.length) continue;
    const evidenceIds = [...new Set(evidence.map((f) => f.id))].filter((id) => id !== seed.id);
    if (!evidenceIds.length) continue;
    cases.push({
      caseId: `SUF-${String(cases.length + 1).padStart(3, "0")}`,
      topicUri: doc.uri,
      topicRel: doc.rel,
      queryClaim: queryFor(seed.statement).claim,
      queryEntity: queryFor(seed.statement).entity,
      seed: { id: seed.id, nativeId: seed.nativeId, statement: seed.statement },
      evidence: evidenceIds.map((id) => {
        const f = doc.facts.find((x) => x.id === id);
        return { id, nativeId: f?.nativeId ?? null, statement: f?.statement ?? "" };
      }),
      labelSource: "assistant_curated",
      rubric: "sufficiency-v1",
      note: "seed cites evidence with 见 Fxxx in the same topic; a sufficient retrieval must return both"
    });
  }
}

const selected = cases.slice(0, 40);
const payload = {
  schemaVersion: 1,
  kind: "sufficiency-cases-v1",
  scopeUri: scope,
  generatedAt: new Date().toISOString(),
  topics: docs.length,
  candidateCases: cases.length,
  cases: selected
};
mkdirSync(resolve(out, ".."), { recursive: true });
writeFileSync(out, JSON.stringify(payload, null, 2) + "\n");
console.log(JSON.stringify({ topics: docs.length, candidateCases: cases.length, selected: selected.length, out }));
console.log(JSON.stringify(selected.slice(0, 4).map((c) => ({ claim: c.queryClaim, entity: c.queryEntity, seed: c.seed.nativeId, evidence: c.evidence.map((e) => e.nativeId) })), null, 1));
