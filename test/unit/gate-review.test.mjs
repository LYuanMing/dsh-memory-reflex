import test from "node:test";
import assert from "node:assert/strict";
import { selectGateRows } from "../../eval/build-gate-review.mjs";

function rows() {
  const out = [];
  for (let i = 0; i < 80; i++) out.push({ id: "R-" + String(i + 1).padStart(3, "0"), decided: i < 30 ? "inject" : "abstain" });
  return out;
}

test("gate sample is deterministic, balanced and unique", () => {
  const input = rows();
  const first = selectGateRows(input, 20);
  const second = selectGateRows(input, 20);
  assert.equal(first.length, 20);
  assert.deepEqual(first.map((r) => r.id), second.map((r) => r.id));
  assert.equal(new Set(first.map((r) => r.id)).size, 20);
  assert.equal(first.filter((r) => r.decided === "inject").length, 10);
  assert.equal(first.filter((r) => r.decided === "abstain").length, 10);
  for (const row of first) assert.ok(input.includes(row));
});

test("gate sample fills from the other stratum when one side is short", () => {
  const input = rows().slice(0, 25);
  const selected = selectGateRows(input, 20);
  assert.equal(selected.length, 20);
  assert.equal(new Set(selected.map((r) => r.id)).size, 20);
  assert.equal(selected.filter((r) => r.decided === "inject").length, 20);
});
