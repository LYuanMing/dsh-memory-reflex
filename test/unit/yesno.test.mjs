import test from "node:test";
import assert from "node:assert/strict";
import { assessGrounding } from "../../core/select/grounding.mjs";
import { createNeed } from "../../core/need/model.mjs";

const scope = "viking://user/admin/memories/topics/openviking/";

function need(question, attribute) {
  return createNeed({
    id: "n-yesno",
    kind: "knowledge",
    question,
    entities: ["Orion"],
    gap: { type: "parameter", description: "parameter" },
    blocking: true,
    step: 1,
    scopeUri: scope,
    structure: { focus: "Orion", requiredAttribute: attribute, conditions: [], goal: question },
  });
}

function fact(statement, { negation = false, hedge = false } = {}) {
  return {
    id: "f-yesno",
    statement,
    negation,
    hedge,
    assertionType: "assertion",
    scopeUri: scope,
    entities: ["Orion", "retry_limit"],
    answersGap: ["parameter"],
    conditions: [],
    exceptions: [],
  };
}

test("a negative deontic answer grounds a yes/no proposal", () => {
  const result = assessGrounding({
    need: need("Orion 的 retry_limit 应该设为 7 吗？", "retry_limit"),
    fact: fact("Orion 的 retry_limit 不应设为 7；当前值为 2。", { negation: true }),
  });
  assert.equal(result.ok, true);
});

test("a positive deontic answer grounds a yes/no proposal", () => {
  const result = assessGrounding({
    need: need("Orion 的 retry_limit 应该设为 7 吗？", "retry_limit"),
    fact: fact("Orion 的 retry_limit 应设为 7；当前值为 2。"),
  });
  assert.equal(result.ok, true);
});

test("a current value alone does not answer a yes/no proposal", () => {
  const result = assessGrounding({
    need: need("Orion 的 retry_limit 应该设为 7 吗？", "retry_limit"),
    fact: fact("Orion 的 retry_limit 当前值为 7。"),
  });
  assert.equal(result.ok, false);
  assert.equal(result.reason, "attribute_gap_mismatch");
});

test("a permissive hedge alone does not answer a yes/no proposal", () => {
  const result = assessGrounding({
    need: need("Orion 的 retry_limit 应该设为 7 吗？", "retry_limit"),
    fact: fact("Orion 的 retry_limit 可以设为 7。", { hedge: true }),
  });
  assert.equal(result.ok, false);
  assert.equal(result.reason, "attribute_gap_mismatch");
});

test("decimal proposals keep the same deontic gate", () => {
  const result = assessGrounding({
    need: need("Orion 的 compaction_threshold 应该设为 0.8 吗？", "compaction_threshold"),
    fact: fact("Orion 的 compaction_threshold 当前值为 0.8。"),
  });
  assert.equal(result.ok, false);
});
