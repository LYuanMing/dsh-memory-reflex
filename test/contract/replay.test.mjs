import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { replayTrace, renderReplay } from "../../core/runtime/replay.mjs";

const trace = JSON.parse(readFileSync(new URL("../fixtures/turns/basic.json", import.meta.url), "utf8"));

test("frozen trace replays shadow and active selection identically", async () => {
  const result = await replayTrace(trace, { auditDir: mkdtempSync(join(tmpdir(), "replay-test-")) });
  assert.equal(result.ok, true);
  assert.equal(result.steps.length, 3);
  assert.equal(result.steps[0].shadow.decision, "inject");
  assert.equal(result.steps[0].active.decision, "inject");
  assert.deepEqual(result.steps[0].shadow.facts, result.steps[0].active.facts);
  assert.equal(result.steps[1].shadow.decision, "abstain");
  assert.equal(result.steps[1].active.decision, "abstain");
  assert.match(renderReplay(result), /frozen-trace replay: OK/);
});

test("frozen trace replay is deterministic", async () => {
  const root = mkdtempSync(join(tmpdir(), "replay-test-"));
  const first = await replayTrace(trace, { auditDir: join(root, "a") });
  const second = await replayTrace(trace, { auditDir: join(root, "b") });
  const shape = (result) => result.steps.map((step) => [step.step, step.shadow.decision, step.shadow.facts.join(",")]);
  assert.deepEqual(shape(first), shape(second));
});
