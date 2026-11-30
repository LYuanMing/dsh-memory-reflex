
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { createHash } from "node:crypto";
import { assessGrounding, containsEntity } from "../core/select/grounding.mjs";

const root = resolve(import.meta.dirname, "..");
const outDir = join(root, "eval", "snapshot-v2");
const lines = (p) => readFileSync(p, "utf8").trim().split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
const facts = lines(join(root, "eval", "snapshot", "facts.jsonl"));
const byId = new Map(facts.map((f) => [f.id, f]));
const sample = JSON.parse(readFileSync(join(root, "eval", "review", "sample.json"), "utf8"));
const sampleRows = sample.rows ?? sample;
const answers = JSON.parse(readFileSync(join(root, "eval", "review", "answers.human.json"), "utf8"));
const oldTasks = new Map(lines(join(root, "eval", "snapshot", "tasks.jsonl")).map((t) => [t.id, t]));
const curated = JSON.parse(readFileSync(join(root, "eval", "curated-v2.json"), "utf8")).positives;
const scopeUri = "viking://user/admin/memories/topics/openviking/";

function sha(v) { return createHash("sha256").update(v).digest("hex"); }
function uniq(xs) { return [...new Set(xs.filter(Boolean))]; }
function pickDistractors(seed, exclude, count = 5) {
  const pool = facts.filter((f) => !exclude.includes(f.id));
  const out = [];
  let start = 0;
  for (let i = 0; i < seed.length; i++) start = (start * 31 + seed.charCodeAt(i)) >>> 0;
  for (let i = 0; out.length < count && i < pool.length; i++) out.push(pool[(start + i) % pool.length].id);
  return uniq(out);
}
function baseTask(fields) {
  return {
    id: fields.id,
    needKind: fields.needKind,
    gapType: fields.gapType,
    question: fields.question,
    entities: fields.entities,
    expectedDecision: fields.expectedDecision,
    expectedFacts: fields.expectedFacts ?? [],
    acceptableFactIds: fields.acceptableFactIds ?? fields.expectedFacts ?? [],
    notNecessaryFactIds: fields.notNecessaryFactIds ?? [],
    candidateIds: fields.candidateIds,
    sourceFact: fields.sourceFact ?? null,
    answer: fields.answer ?? null,
    labelSource: fields.labelSource,
    labelReason: fields.labelReason,
    expectedAbstainReason: fields.expectedAbstainReason ?? null,
    context: fields.context,
    semanticCheck: fields.semanticCheck ?? null,
    traceSource: fields.traceSource ?? "none",
    rationale: fields.rationale
  };
}
function contextFor(question, known = [], next = null) {
  return { taskSummary: question, recentTools: [], lastError: null, knownFactIds: known, nextDecision: next ?? question };
}

const tasks = [];
// 1) 20 human-reviewed necessity rows. 9 injections become hard negatives (human says abstain); REV-005 stays positive.
for (const row of sampleRows) {
  const old = oldTasks.get(row.taskId);
  const human = answers.answers[row.id];
  const fact = row.expectedFacts?.[0] ? byId.get(row.expectedFacts[0].id) : null;
  const inject = human?.shouldAbstain === "no";
  const expectedFacts = inject && fact ? [fact.id] : [];
  const near = !inject && fact ? [fact.id] : [];
  const candidateIds = uniq([fact?.id, ...pickDistractors("human-" + row.id, uniq([fact?.id]), 5)]);
  tasks.push(baseTask({
    id: row.id, needKind: old?.needKind ?? row.needKind, gapType: old?.gapType ?? row.gapType,
    question: row.question, entities: old?.entities ?? [], expectedDecision: inject ? "inject" : "abstain",
    expectedFacts, acceptableFactIds: expectedFacts, notNecessaryFactIds: near, candidateIds,
    sourceFact: fact?.id ?? null, answer: null,
    labelSource: "human-review-2026-11-28", labelReason: human?.notes ?? "",
    expectedAbstainReason: inject ? null : (!fact ? "no_candidate" : (row.id === "REV-002" || row.id === "REV-009" ? "ambiguous_question" : "attribute_gap_mismatch")),
    context: contextFor(row.question, [], "是否需要为当前问题补充这条事实？"),
    traceSource: "human-review-visible-material-no-tool-trace",
    rationale: "Human 2026-11-28 judgement; see eval/review/answers.human.json"
  }));
}

// 2) 40 curated positives from anchored facts. Each question names the entity and the requested attribute.
for (const item of curated) {
  const fact = byId.get(item.factId);
  if (!fact) throw new Error("missing curated fact " + item.nativeId + " / " + item.factId);
  const answerInFact = fact.statement.includes(item.answer);
  const entityInFact = containsEntity(fact.statement, item.entity);
  const questionMentions = item.question.toLowerCase().includes(item.entity.toLowerCase());
  if (!entityInFact || !questionMentions) throw new Error("curated semantic check failed: " + item.nativeId + " " + item.entity);
  if (!answerInFact) throw new Error("curated answer not in fact: " + item.nativeId + " " + item.answer);
  const candidateIds = uniq([fact.id, ...pickDistractors("curated-" + item.nativeId + "-" + item.entity, [fact.id], 5)]);
  tasks.push(baseTask({
    id: "V2-P" + String(tasks.length + 1).padStart(3, "0"),
    needKind: item.gap === "failure_cause" ? "recovery" : item.gap === "counterexample" ? "counterevidence" : item.gap === "step" ? "procedure" : item.gap === "condition" || item.gap === "parameter" ? "constraint" : "knowledge",
    gapType: item.gap, question: item.question, entities: [item.entity],
    expectedDecision: "inject", expectedFacts: [fact.id], acceptableFactIds: [fact.id], notNecessaryFactIds: [],
    candidateIds, sourceFact: fact.id, answer: item.answer,
    labelSource: "assistant-curated-anchored-2026-11-28",
    labelReason: "Scenario asks for " + item.entity + "; expected fact contains the answer span. Not human-reviewed.",
    context: contextFor(item.scenario ?? item.question, item.knownFactIds ?? [], item.nextDecision ?? ("确认 " + item.entity + " 的 " + item.gap + " 后再继续")),
    semanticCheck: { questionMentionsEntity: questionMentions, entityInFact, answerInFact, answer: item.answer },
    traceSource: "assistant-authored-scenario-no-tool-trace",
    rationale: "Anchored extraction; scenario, answer and entity checked in the source fact"
  }));
}

// 3) 20 hard negatives: 10 wrong-entity, 10 wrong-attribute. The near-miss fact is in the candidate pool.
const wrongEntities = ["DSHarness", "OpenVikingData", "MemoryReflex", "RAG", "LLM", "JSON", "turn", "Agent", "BS21E", "MVP"];
const positives = tasks.filter((t) => t.expectedDecision === "inject");
const positivesUnique = [];
const seenSource = new Set();
for (const p of positives) { if (!seenSource.has(p.sourceFact)) { seenSource.add(p.sourceFact); positivesUnique.push(p); } }
let wrongEntityCount = 0;
const usedWrongEntities = new Set();
for (const p of positivesUnique) {
  if (wrongEntityCount >= 10) break;
  const fact = byId.get(p.sourceFact);
  if (!fact) continue;
  const other = wrongEntities.find((e) => !usedWrongEntities.has(e) && !fact.statement.toLowerCase().includes(e.toLowerCase()) && e.toLowerCase() !== String(p.entities[0]).toLowerCase());
  if (!other) continue;
  usedWrongEntities.add(other);
  const attr = String(p.entities[0]);
  const q = p.gapType === "parameter" ? "配置项 " + other + " 的 " + attr + " 应设为多少？" : p.gapType === "version" ? other + " 的版本是什么？" : p.gapType === "step" ? other + " 的操作步骤是什么？" : other + " 是什么？";
  const candidateIds = uniq([fact.id, ...pickDistractors("hard-entity-" + p.id, [fact.id], 5)]);
  tasks.push(baseTask({
    id: "V2-N" + String(tasks.length + 1).padStart(3, "0"),
    needKind: "knowledge", gapType: p.gapType, question: q, entities: [other],
    expectedDecision: "abstain", expectedFacts: [], acceptableFactIds: [], notNecessaryFactIds: [fact.id],
    candidateIds, sourceFact: fact.id, answer: null,
    labelSource: "assistant-curated-anchored-2026-11-28", labelReason: "Entity mismatch: the question asks about " + other + " but the near-miss fact is about " + p.entities[0] + ".",
    expectedAbstainReason: "entity_mismatch", context: contextFor(q, [], "确认 " + other + " 的 " + p.gapType),
    semanticCheck: { questionMentionsEntity: true, entityInFact: false, answerInFact: false, nearMissFact: fact.id },
    traceSource: "synthetic-control-no-tool-trace",
    rationale: "Wrong-entity hard negative; correct result is abstain"
  }));
  wrongEntityCount++;
}
let wrongAttrCount = 0;
for (const p of positivesUnique) {
  if (wrongAttrCount >= 10) break;
  const fact = byId.get(p.sourceFact);
  if (!fact) continue;
  const entity = String(p.entities[0]);
  const map = { parameter: "step", version: "step", definition: "version", condition: "counterexample", failure_cause: "parameter", counterexample: "parameter", step: "version" };
  const wanted = map[p.gapType] ?? "version";
  const q = wanted === "step" ? entity + " 的操作步骤是什么？" : wanted === "version" ? entity + " 的版本是什么？" : wanted === "parameter" ? "配置项 " + entity + " 的取值或限制是什么？" : entity + " 有哪些反例或失败记录？";
  const probe = { question: q, entities: [entity], gap: { type: wanted }, scopeUri };
  if (assessGrounding({ need: probe, fact }).ok) continue;
  const candidateIds = uniq([fact.id, ...pickDistractors("hard-attr-" + p.id, [fact.id], 5)]);
  tasks.push(baseTask({
    id: "V2-N" + String(tasks.length + 1).padStart(3, "0"),
    needKind: wanted === "step" ? "procedure" : wanted === "counterexample" ? "counterevidence" : "knowledge",
    gapType: wanted, question: q, entities: [entity],
    expectedDecision: "abstain", expectedFacts: [], acceptableFactIds: [], notNecessaryFactIds: [fact.id],
    candidateIds, sourceFact: fact.id, answer: null,
    labelSource: "assistant-curated-anchored-2026-11-28", labelReason: "Attribute mismatch: question asks for " + wanted + " but the near-miss fact carries " + p.gapType + ".",
    expectedAbstainReason: "attribute_gap_mismatch", context: contextFor(q, [], "确认 " + entity + " 的 " + wanted),
    semanticCheck: { questionMentionsEntity: true, entityInFact: true, answerInFact: false, nearMissFact: fact.id },
    traceSource: "synthetic-control-no-tool-trace",
    rationale: "Wrong-attribute hard negative; correct result is abstain"
  }));
  wrongAttrCount++;
}

// 4) 20 unknown-entity controls.
for (let i = 0; i < 20; i++) {
  const entity = "ZZZ-UNKNOWN-" + (i + 1);
  const q = entity + " 的版本是什么？";
  tasks.push(baseTask({
    id: "V2-N" + String(tasks.length + 1).padStart(3, "0"),
    needKind: "knowledge", gapType: "version", question: q, entities: [entity],
    expectedDecision: "abstain", expectedFacts: [], acceptableFactIds: [], notNecessaryFactIds: [],
    candidateIds: pickDistractors("unknown-" + i, [], 5), sourceFact: null, answer: null,
    labelSource: "negative-control-2026-11-28", labelReason: "No fact in the snapshot mentions this entity.",
    expectedAbstainReason: "no_candidate", context: contextFor(q, [], "没有可用的 " + entity + " 记忆"),
    semanticCheck: { questionMentionsEntity: true, entityInFact: false, answerInFact: false },
    traceSource: "synthetic-control-no-tool-trace",
    rationale: "Unknown-entity control"
  }));
}

const finalTasks = tasks.slice(0, 100);
if (finalTasks.length !== 100) throw new Error("expected 100 tasks, got " + finalTasks.length);
mkdirSync(outDir, { recursive: true });
const jsonl = (rows) => rows.map((r) => JSON.stringify(r)).join("\n") + "\n";
const factsText = jsonl(facts);
const tasksText = jsonl(finalTasks);
writeFileSync(join(outDir, "facts.jsonl"), factsText);
writeFileSync(join(outDir, "tasks.jsonl"), tasksText);
const manifest = {
  schemaVersion: 2,
  kind: "verified-anchored-v2",
  project: "openviking",
  scopeUri,
  generatedAt: new Date().toISOString(),
  tasks: finalTasks.length,
  positives: finalTasks.filter((t) => t.expectedDecision === "inject").length,
  negatives: finalTasks.filter((t) => t.expectedDecision === "abstain").length,
  sources: {
    humanReview: finalTasks.filter((t) => t.labelSource === "human-review-2026-11-28").length,
    curatedPositives: finalTasks.filter((t) => t.labelSource === "assistant-curated-anchored-2026-11-28" && t.expectedDecision === "inject").length,
    hardNegatives: finalTasks.filter((t) => t.labelSource === "assistant-curated-anchored-2026-11-28" && t.expectedDecision === "abstain").length,
    unknownControls: finalTasks.filter((t) => t.labelSource === "negative-control-2026-11-28").length
  },
  facts: facts.length,
  // Backward-compatible array hashes (the historical convention).  The
  // file hashes are the canonical byte identity; frozen-case builders must
  // use them so the manifest and the file agree.
  factsSha256: sha(JSON.stringify(facts)),
  tasksSha256: sha(JSON.stringify(finalTasks)),
  factsFileSha256: sha(factsText),
  tasksFileSha256: sha(tasksText),
  hashConvention: "factsSha256/tasksSha256 hash JSON.stringify(parsed array); factsFileSha256/tasksFileSha256 hash the exact file bytes",
  limitation: "20 rows are the user's 2026-11-28 human review. 40 positives are assistant-curated from anchored source facts (entity, attribute, answer span checked). 20 hard negatives and 20 unknown controls have no human label. This is an offline necessity benchmark, not Task Success and not a real Agent execution-trace dataset."
};
writeFileSync(join(outDir, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
console.log(JSON.stringify(manifest, null, 2));
