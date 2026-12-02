import test from "node:test";
import assert from "node:assert/strict";
import { compareTaskRuns } from "../../eval/lib/compare-task-runs.mjs";

function run(rows) { return { results: rows }; }
function row(arm, task, outcome, answer) { return { arm, task, outcome, answer }; }

test("identical runs agree on every row", () => {
  const a = run([row("A", "T1", "wrong", "4096"), row("B", "T1", "success", "6000")]);
  const b = run([row("A", "T1", "wrong", "4096"), row("B", "T1", "success", "6000")]);
  const report = compareTaskRuns(a, b);
  assert.equal(report.compared, 2);
  assert.equal(report.outcomeAgreement, 1);
  assert.equal(report.answerAgreement, 1);
  assert.deepEqual(report.flips, []);
});

test("a wrong-to-wrong answer change is not an outcome flip", () => {
  const report = compareTaskRuns(run([row("A", "T1", "wrong", "4096")]), run([row("A", "T1", "wrong", "1024")]));
  assert.equal(report.outcomeAgreement, 1);
  assert.equal(report.answerAgreement, 0);
  assert.deepEqual(report.flips, []);
  assert.equal(report.answerChanges.length, 1);
});

test("punctuation and case do not count as answer changes", () => {
  const report = compareTaskRuns(run([row("B", "T2", "success", "300 秒")]), run([row("B", "T2", "success", "300秒,")]));
  assert.equal(report.answerAgreement, 1);
});

test("missing rows are counted separately from flips", () => {
  const report = compareTaskRuns(run([row("A", "T1", "wrong", "1")]), run([row("A", "T1", "wrong", "1"), row("A", "T2", "success", "2")]));
  assert.equal(report.compared, 1);
  assert.equal(report.missing, 1);
  assert.deepEqual(report.arms.map((a) => a.arm), ["A"]);
});
