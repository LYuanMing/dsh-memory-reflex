import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { assessGapCoverage } from "../../core/select/necessity.mjs";
import { makeConfig } from "../helpers.mjs";

const snapshot = readFileSync(new URL("../../eval/snapshot/facts.jsonl", import.meta.url), "utf8")
  .trim().split("\n").map((line) => JSON.parse(line));
const fact = (id) => snapshot.find((f) => f.id === id);

const config = makeConfig({ select: { grounding: true, minRelevance: 0 } });
const scope = "viking://user/admin/memories/topics/openviking/";

function need(question, entities, gap, extra = {}) {
  return {
    id: "need-case", kind: "knowledge", question, entities,
    gap: { type: gap, description: gap }, blocking: true, confidence: 0.8,
    ruleId: "R1", status: "open", epoch: 0, createdAtStep: 1,
    scopeUri: scope, ...extra
  };
}

function gate(n, f) {
  return assessGapCoverage({ need: n, facts: [f], config });
}

test("S03 responsibility-boundary question accepts the topics schema decision fact", () => {
  const r = gate(need("topics 记忆类型的职责边界是什么？", ["topics"], "condition"), fact("F7cc4d19e4f"));
  assert.equal(r.ok, true);
  assert.equal(r.covered[0].method, "grounded:condition");
});

test("S08 constraint phrasing accepts the same boundary fact", () => {
  const r = gate(need("必须按 topics 记忆类型职责边界处理，具体是什么？", ["topics"], "condition"), fact("F7cc4d19e4f"));
  assert.equal(r.ok, true);
  assert.equal(r.covered[0].method, "grounded:condition");
});

test("CASE-C known-limitations question rejects an installed-version fact", () => {
  const r = gate(need("目前 OpenViking 自定义话题记忆架构有哪些已知限制？", ["OpenViking", "自定义话题记忆架构"], "condition"), fact("F2240ec3957"));
  assert.equal(r.ok, false);
  assert.equal(r.rejected[0].reason, "attribute_gap_mismatch");
});

test("CASE-B stage-specific brief rejects a fact from another stage", () => {
  const q = "Phase 5.9.3 阶段只允许整合同条件同证据版本的事实；反例不必然语义相关性低怎么处理？";
  const r = gate(need(q, ["Phase 5.9.3"], "condition"), fact("F7b5f3d40d6"));
  assert.equal(r.ok, false);
  assert.equal(r.rejected[0].reason, "entity_mismatch");
});
