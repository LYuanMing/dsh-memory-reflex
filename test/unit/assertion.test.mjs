import test from "node:test";
import assert from "node:assert/strict";
import { assertionUsable, classifyAssertion, compareTemporal, versionOf } from "../../core/facts/assertion.mjs";
import { makeFact } from "../helpers.mjs";

test("P021 meta commentary is not a knowledge assertion", () => {
  const text = "抽查 F010 时提到 topK=5，这只是一个问题「topK 默认是多少？」的记录。";
  assert.notEqual(classifyAssertion(text), "assertion");
  assert.equal(assertionUsable(classifyAssertion(text), { question: "topK 默认值是多少？" }), false);
});

test("a real value assertion remains injectable", () => {
  assert.equal(classifyAssertion("topK 默认值是 5。"), "assertion");
  assert.equal(assertionUsable("assertion"), true);
});

test("a change record that raises a value is not meta commentary", () => {
  const text = "检索意图识别：把 retrieval.recall_intent_timeout_s 提到 30.0 后，IntentAnalyzer.analyze 直接调用成功。";
  assert.equal(classifyAssertion(text), "assertion");
  assert.equal(assertionUsable(classifyAssertion(text), { question: "retrieval.recall_intent_timeout_s 默认是多少秒？" }), true);
});

test("a change record is an assertion, not automatically outdated", () => {
  assert.equal(classifyAssertion("timeout 已从 600 调整为 900。"), "assertion");
  assert.equal(classifyAssertion("旧值是 600，已被 900 取代。"), "outdated");
});

test("conditional knowledge is not a hypothesis", () => {
  assert.equal(classifyAssertion("如果使用 v1.4，则串口必须为 COM15。"), "assertion");
});

test("P036 old and new values are ordered by version and source order", () => {
  const oldFact = makeFact({ statement: "timeout 默认值是 600。", sourceOrder: 1, validFrom: 100 });
  const newFact = makeFact({ statement: "timeout 默认值是 900。", sourceOrder: 9, validFrom: 200 });
  assert.equal(compareTemporal(newFact, oldFact), "newer");
  assert.equal(compareTemporal(oldFact, newFact), "older");
  assert.equal(versionOf("v4.1 的 timeout 是 900"), "4.1");
});

test("an outdated fact is usable only for a historical question", () => {
  assert.equal(assertionUsable("outdated", { question: "旧版本的 timeout 是多少？" }), true);
  assert.equal(assertionUsable("outdated", { question: "当前 timeout 是多少？" }), false);
});
