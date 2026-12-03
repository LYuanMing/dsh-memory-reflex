import test from "node:test";
import assert from "node:assert/strict";
import { factsFromDocuments, mergeRanked, rankFacts } from "../../core/retrieval/rank.mjs";
import { makeConfig, makeFact } from "../helpers.mjs";

const config = makeConfig({ retrieval: { maxFactsPerTopic: 2 } });
const need = {
  id: "need-1", question: "COM15 的波特率上限是多少？", entities: ["COM15"],
  gap: { type: "parameter" }, structure: { focus: "COM15", requiredAttribute: "parameter" }, scopeUri: "viking://user/admin/memories/topics/test-project/"
};

test("fact ranking puts the entity attribute answer above a nearby distractor", () => {
  const target = makeFact({ id: "F001", statement: "COM15 的波特率上限是 115200。", answersGap: ["parameter"], entities: ["COM15"] });
  const distractor = makeFact({ id: "F002", statement: "COM15 已释放，可以重新烧录。", answersGap: ["condition"], entities: ["COM15"] });
  const ranked = rankFacts({ facts: [distractor, target], need, decisionFrame: null, config });
  assert.equal(ranked[0].fact.id, "F001");
  assert.ok(ranked[0].score > ranked[1].score);
  assert.equal(ranked[0].components.entity, 1);
  assert.equal(ranked[0].components.attribute, 1);
});

test("scope mismatch is filtered before truncation", () => {
  const inScope = makeFact({ id: "F001", statement: "COM15 的波特率上限是 115200。" });
  const outScope = makeFact({ id: "F002", statement: "COM15 的波特率上限是 9600。", scopeUri: "viking://user/admin/memories/topics/other-project/" });
  const ranked = rankFacts({ facts: [outScope, inScope], need, decisionFrame: null, config });
  assert.equal(ranked.length, 1);
  assert.equal(ranked[0].fact.id, "F001");
});

test("per-topic cap is applied after ranking, not by arrival order", () => {
  const docs = [{ parsed: { facts: [
    makeFact({ id: "F001", statement: "COM15 已释放。" }),
    makeFact({ id: "F002", statement: "COM15 的波特率上限是 115200。" }),
    makeFact({ id: "F003", statement: "COM15 的波特率下限是 9600。" })
  ] } }];
  const facts = factsFromDocuments(docs, { need, decisionFrame: null, config });
  assert.equal(facts.length, 2);
  assert.ok(facts.some((f) => f.id === "F002"));
});

test("mergeRanked returns a bounded ranked union without duplicate ids", () => {
  const a = makeFact({ id: "F001", statement: "COM15 已释放。" });
  const b = makeFact({ id: "F002", statement: "COM15 的波特率上限是 115200。" });
  const merged = mergeRanked([a], [b, a], { max: 1, need, decisionFrame: null, config });
  assert.equal(merged.length, 1);
  assert.equal(merged[0].id, "F002");
});

test("ranking credits a related-gap fact that the hard gate would accept", () => {
  const f064 = makeFact({
    id: "F064", statement: "本机是 OpenViking 0.5.3，支持原生自定义话题 Schema 和精确补丁。",
    answersGap: ["version"], entities: ["OpenViking"], evidenceLevel: "conclusion"
  });
  const localNeed = {
    id: "need-f064", question: "任务：设计 Schema 验证方案；即将执行工具 run_code：Read operational guidance for safe OpenViking inspection；需要哪些历史条件或限制？",
    entities: ["OpenViking"], gap: { type: "parameter" },
    structure: { focus: "OpenViking", requiredAttribute: "parameter" },
    scopeUri: "viking://user/admin/memories/topics/test-project/"
  };
  const ranked = rankFacts({ facts: [f064], need: localNeed, decisionFrame: null, config });
  assert.equal(ranked[0].components.relatedGap, 1);
  assert.equal(ranked[0].components.grounded, 1);
});

test("factRanking=false preserves arrival order for the ablation", () => {
  const first = makeFact({ id: "F001", statement: "COM15 已释放。" });
  const second = makeFact({ id: "F002", statement: "COM15 的波特率上限是 115200。" });
  const abl = makeConfig({ retrieval: { maxFactsPerTopic: 2, factRanking: false } });
  const merged = mergeRanked([], [first, second], { max: 1, need, decisionFrame: null, config: abl });
  assert.equal(merged[0].id, "F001");
  const docs = [{ parsed: { facts: [first, second] } }];
  assert.deepEqual(factsFromDocuments(docs, { need, decisionFrame: null, config: abl }).map((f) => f.id), ["F001", "F002"]);
});
test("optional fact-api candidates cannot crowd the base path out of the cap", () => {
  const base = [
    makeFact({ id: "Fbase", statement: "COM15 的波特率上限是 115200。", answersGap: ["parameter"], entities: ["COM15"] }),
    ...Array.from({ length: 59 }, (_, i) => makeFact({
      id: "Fprimary" + i, statement: "COM15 的波特率上限是 115200（基线 " + i + "）。", answersGap: ["parameter"], entities: ["COM15"]
    }))
  ];
  const extras = Array.from({ length: 40 }, (_, i) => makeFact({
    id: "Fapi" + i, origin: "fact-api",
    statement: "COM15 的波特率上限是 115200（断言 " + i + "）。", answersGap: ["parameter"], entities: ["COM15"]
  }));
  const merged = mergeRanked(base, extras, { max: 64, need, decisionFrame: null, config });
  assert.ok(merged.some((f) => f.id === "Fbase"));
  assert.equal(merged.filter((f) => f.origin === "fact-api").length, 16);
});

test("a short base pool still admits optional candidates into free slots", () => {
  const base = [makeFact({ id: "Fbase", statement: "COM15 已释放。", answersGap: ["condition"], entities: ["COM15"] })];
  const extras = Array.from({ length: 3 }, (_, i) => makeFact({ id: "Fapi" + i, origin: "fact-api", statement: "COM15 的波特率上限是 115200（" + i + "）。" }));
  const merged = mergeRanked(base, extras, { max: 64, need, decisionFrame: null, config });
  assert.equal(merged.length, 4);
});

test("independent fact-index candidates keep a slot quota beside the topic path", () => {
  const base = Array.from({ length: 64 }, (_, i) => makeFact({
    id: "Ftopic" + i, statement: "COM15 的波特率上限是 115200（topic " + i + "）。", answersGap: ["parameter"], entities: ["COM15"]
  }));
  const indexed = Array.from({ length: 40 }, (_, i) => makeFact({
    id: "Findex" + i, origin: "fact-index",
    statement: "COM15 烧录失败原因是端口被占用（index " + i + "）。", answersGap: ["failure_cause"], entities: ["COM15"]
  }));
  const merged = mergeRanked(base, indexed, { max: 64, need, decisionFrame: null, config, extraOrigin: "fact-index" });
  assert.equal(merged.filter((f) => f.origin === "fact-index").length, 16);
});
