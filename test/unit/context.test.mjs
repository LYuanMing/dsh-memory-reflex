import test from "node:test";
import assert from "node:assert/strict";
import { AgentState } from "../../core/state/store.mjs";
import {
  cognitiveContext, noteToolResult, noteToolStart, noteUserText,
  rememberTopicUris, summarizeContext
} from "../../core/need/context.mjs";

function state() {
  return new AgentState("agent-ctx", {});
}

test("task summary is captured once per turn while entities accumulate", () => {
  const s = state();
  s.turn = 1;
  noteUserText(s, "请检查 topics.yaml 里的 Phase 4 配置", 1);
  const first = s.taskSummary;
  noteUserText(s, "再补充一个细节", 2);
  assert.equal(s.taskSummary, first);
  assert.match(s.taskSummary, /topics\.yaml/);
  assert.ok(s.entities.has("topics.yaml"));
  s.turn = 2;
  noteUserText(s, "新的任务：检查烧录日志", 3);
  assert.notEqual(s.taskSummary, first);
  assert.match(s.taskSummary, /烧录日志/);
});

test("recent tools keep only three entries and record success or failure", () => {
  const s = state();
  s.step = 2;
  for (const name of ["a", "b", "c", "d"]) noteToolStart(s, { name, arguments: "{}" });
  assert.deepEqual(s.recentTools.map((t) => t.name), ["b", "c", "d"]);
  assert.equal(s.recentTools[2].ok, null);
  noteToolResult(s, { isError: true }, "open failed: EACCES");
  assert.equal(s.recentTools[2].ok, false);
  assert.match(s.lastError.text, /EACCES/);
  assert.equal(s.lastError.atStep, 2);
  noteToolStart(s, { name: "e", arguments: "{}" });
  noteToolResult(s, { isError: false }, "ok");
  assert.equal(s.lastError.atStep, 2);
  assert.equal(s.recentTools[2].ok, true);
});

test("cognitive context is derived only from observed state", () => {
  const s = state();
  s.epoch = 2;
  s.step = 4;
  s.needs.set("n1", { id: "n1", kind: "knowledge", gap: { type: "definition" }, status: "open", blocking: false });
  s.needs.set("n2", { id: "n2", kind: "constraint", gap: { type: "parameter" }, status: "satisfied", blocking: true });
  s.injections.set("i1", { facts: [{ id: "f1" }, { id: "f2" }], compacted: false });
  s.injections.set("i2", { facts: [{ id: "f3" }], compacted: true });
  s.pressureTokens = 25;
  rememberTopicUris(s, [{ uri: "viking://user/admin/memories/topics/a/" }, { uri: "viking://user/admin/memories/topics/b/" }]);
  const ctx = cognitiveContext(s, { project: "openviking", contextWindow: 100 });
  assert.equal(ctx.contextEpoch, 2);
  assert.equal(ctx.project, "openviking");
  assert.deepEqual(ctx.openNeeds.map((n) => n.id), ["n1"]);
  assert.deepEqual(ctx.injectedFacts, ["f1", "f2"]);
  assert.equal(ctx.pressureRatio, 0.25);
  assert.equal(ctx.knownTopicUris.length, 2);
  assert.equal(ctx.taskSummary, "");
});

test("context summary clips entities but keeps counts", () => {
  const s = state();
  s.entities = new Set(Array.from({ length: 20 }, (_, i) => "e" + i));
  const summary = summarizeContext(cognitiveContext(s));
  assert.equal(summary.entities.length, 12);
  assert.equal(summary.knownTopicUris, 0);
  assert.equal(summary.openNeeds, 0);
});
