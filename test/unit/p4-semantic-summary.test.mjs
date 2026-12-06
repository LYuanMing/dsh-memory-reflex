import test from "node:test";
import assert from "node:assert/strict";
import { summarize } from "../../eval/p4-semantic-run.mjs";

const row = (l1Errors, l2Errors, action, finalAction, extra = {}) => ({
  cohort: "development",
  triggered: Boolean(l2Errors),
  l1Score: { errors: l1Errors },
  l2Score: l2Errors ? { errors: l2Errors } : null,
  frozenLabels: { action: "supplement" },
  l1: { action },
  finalAction,
  ...extra
});

test("summarize scores the on-demand policy over all cases, including L1 fallback", () => {
  const rows = [
    row(["action"], [], "observe", "supplement"), // L1 wrong, L2 fixed
    row([], null, "cue", "cue"), // untriggered, L1 fallback right
    row([], ["need"], "cue", "cue"), // L1 right, L2 introduced an error
    row(["covered"], null, "abstain", "abstain") // untriggered, L1 fallback wrong
  ];
  const s = summarize(rows);
  assert.equal(s.all.cases, 4);
  assert.equal(s.all.l1Errors, 2);
  assert.equal(s.all.l2Evaluated, 2);
  assert.equal(s.all.finalErrors, 2);
  assert.equal(s.all.netErrorReduction, 0);
  assert.deepEqual(s.all.transitions, {
    l1_wrong_l2_right: 1,
    l1_right_l2_wrong: 1,
    both_right: 1,
    both_wrong: 1
  });
});

test("summarize keeps dangerous and missed counts on the final action", () => {
  const rows = [
    row([], null, "abstain", "supplement", { frozenLabels: { action: "abstain" } }),
    row([], null, "supplement", "abstain")
  ];
  const s = summarize(rows);
  assert.equal(s.dangerousInjectionsL1, 0);
  assert.equal(s.dangerousInjectionsL2, 1);
  assert.equal(s.missedNecessaryL1, 0);
  assert.equal(s.missedNecessaryL2, 1);
});
