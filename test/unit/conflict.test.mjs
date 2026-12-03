import test from "node:test";
import assert from "node:assert/strict";
import { crossCandidateConflicts } from "../../core/select/conflict.mjs";

const fact = (id, statement) => ({ id, nativeId: id, statement, entities: [] });

test("equal numbers with different units are a value conflict", () => {
  const out = crossCandidateConflicts({
    chosen: [fact("A", "size 为 512 MB。")],
    covered: [fact("A", "size 为 512 MB。"), fact("B", "size 为 512 GB。")],
    attributeHints: ["size"],
  });
  assert.equal(out.length, 1);
  assert.equal(out[0].chosenId, "A");
  assert.equal(out[0].otherId, "B");
});

test("the same value in the same unit is not a conflict", () => {
  const out = crossCandidateConflicts({
    chosen: [fact("A", "timeoutMs 为 30000 毫秒。")],
    covered: [fact("A", "timeoutMs 为 30000 毫秒。"), fact("B", "timeoutMs 为 30000 毫秒。")],
    attributeHints: ["timeoutMs"],
  });
  assert.deepEqual(out, []);
});
