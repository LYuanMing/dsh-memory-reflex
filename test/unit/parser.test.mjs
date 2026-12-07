import test from "node:test";
import assert from "node:assert/strict";
import { parseTopicsDocument, inferGapKinds, extractEntities, extractQuestionEntities } from "../../core/facts/parser.mjs";

const uri = "viking://user/admin/memories/topics/test-project/";
const text = "# 测试话题\n\n- F001 [观察；用户报告，未独立核验] 尚未证实 urgent 能够改变排期优先级。\n  第二行补充。\n- F002 [已验证；配置] 固件 v1.4 需要串口 COM15。\n";

test("parses native facts, tags and continuation", () => {
  const d = parseTopicsDocument(text, { uri, docRevision: "d1", scopeUri: uri });
  assert.equal(d.degraded, false);
  assert.equal(d.facts.length, 2);
  assert.equal(d.facts[0].nativeId, "F001");
  assert.match(d.facts[0].id, /^F[0-9a-f]{10}$/);
  assert.match(d.facts[0].statement, /第二行补充/);
  assert.equal(d.facts[1].evidenceLevel, "verified");
  assert.ok(d.facts[1].answersGap.includes("version"));
});

test("empty fact list with body is degraded, not silently empty", () => {
  const d = parseTopicsDocument("# topic\n\n这是一段 overview，没有 F 行。", { uri, docRevision: "d1", scopeUri: uri });
  assert.equal(d.degraded, true);
  assert.equal(d.facts.length, 0);
});

test("revision is stable for the same document and statement", () => {
  const a = parseTopicsDocument(text, { uri, docRevision: "d1", scopeUri: uri }).facts[0];
  const b = parseTopicsDocument(text, { uri, docRevision: "d1", scopeUri: uri }).facts[0];
  assert.equal(a.revision, b.revision);
  assert.equal(a.id, b.id);
});

test("a numeric value change is parameter knowledge even without the word 参数", () => {
  assert.ok(inferGapKinds("`timeout` 900 → 300，重试 1 → 2。", []).includes("parameter"));
  assert.ok(inferGapKinds("max_concurrent=2", []).includes("parameter"));
  assert.ok(inferGapKinds("实测工具跑 COM15 时 port_held('COM15')=True", []).includes("failure_cause"));
});

test("gap inference covers version/parameter/condition", () => {
  assert.ok(inferGapKinds("固件 v1.4 需要串口 COM15", []).includes("version"));
  assert.ok(inferGapKinds("仅当温度低于 10 度时适用", []).includes("condition"));
});

test("entities drop generic actions and keep a phase identifier together", () => {
  assert.deepEqual(extractEntities("分析 Phase 5.9.3 的下一步"), ["Phase 5.9.3"]);
  assert.deepEqual(extractEntities("COM15 打不开，为什么？"), ["COM15"]);
});

test("entities survive full-width question marks and drop interrogative prefixes", () => {
  assert.deepEqual(extractEntities("什么是合成消息？"), ["合成消息"]);
  assert.ok(extractEntities("如何配置 maxTopics？").includes("maxTopics"));
  assert.ok(!extractEntities("为什么失败？").some((e) => e.startsWith("为什么")));
});

test("question entities strip the interrogative frame instead of keeping a clause", () => {
  assert.deepEqual(extractQuestionEntities("在什么条件下事实集合值得注入？"), ["事实集合"]);
  assert.ok(extractQuestionEntities("死锁的根因是什么？").includes("死锁"));
  assert.ok(extractQuestionEntities("topics 记忆类型职责边界是什么？").includes("记忆类型职责边界"));
  assert.ok(extractQuestionEntities("recallMaxTokens 最多可以设多少？").includes("recallMaxTokens"));
});

test("question entities shrink to the subject, not the whole question", () => {
  const entities = extractQuestionEntities("在什么条件下事实集合值得注入？");
  assert.ok(entities.every((entity) => !/值得注入|在什么条件/.test(entity)));
});

test("question entities keep a long technical attribute after the owner", () => {
  const entities = extractQuestionEntities("OpenViking 的 commitTokenThreshold 是多少？");
  assert.ok(entities.includes("OpenViking"));
  assert.ok(entities.includes("commitTokenThreshold"));
});

test("parses disambiguated native ids F001a/F001b without merging them into F001", () => {
  const doc = "# split\n\n- F001a [观察] 第一个独立断言。\n- F001b [观察] 第二个独立断言。\n- F001 [观察] 未带后缀的父断言。\n";
  const d = parseTopicsDocument(doc, { uri, docRevision: "d1", scopeUri: uri });
  assert.equal(d.facts.length, 3);
  assert.deepEqual(d.facts.map((f) => f.nativeId), ["F001a", "F001b", "F001"]);
  assert.equal(new Set(d.facts.map((f) => f.id)).size, 3);
  assert.match(d.facts[0].id, /^F[0-9a-f]{10}$/);
  assert.notEqual(d.facts[0].id, d.facts[2].id);
});
