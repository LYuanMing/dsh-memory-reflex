import test from "node:test";
import assert from "node:assert/strict";
import { assessP3Uncertainty } from "../../core/select/p3-uncertainty.mjs";

const need = { id: "need-1", status: "open" };

test("post-selection conditional validity triggers one bounded uncertainty case", () => {
  const fact = { id: "F1", knowledgeValidity: { status: "conditional", reason: "unknown_validity" } };
  const result = assessP3Uncertainty({
    decision: { groups: [{ need, facts: [fact] }] },
    needs: [need],
    candidatesFor: () => [],
    config: {}
  });
  assert.equal(result.trigger, true);
  assert.equal(result.cases.length, 1);
  assert.equal(result.cases[0].kind, "post_selection");
  assert.deepEqual(result.cases[0].reasons, ["unknown_validity"]);
  assert.deepEqual(result.cases[0].facts, [{ id: "F1", validity: "conditional", reason: "unknown_validity" }]);
});

test("current validity in a selected group does not trigger", () => {
  const fact = { id: "F1", knowledgeValidity: { status: "current", reason: "source_backed_current" } };
  const result = assessP3Uncertainty({
    decision: { groups: [{ need, facts: [fact] }] },
    needs: [need],
    candidatesFor: () => [],
    config: {}
  });
  assert.equal(result.trigger, false);
  assert.deepEqual(result.cases, []);
});

test("an abstention without raw candidates does not trigger", () => {
  const result = assessP3Uncertainty({
    decision: { abstained: [{ need: need.id, reason: "gap_not_covered" }] },
    needs: [need],
    candidatesFor: () => [],
    config: {}
  });
  assert.equal(result.trigger, false);
});
