import test from "node:test";
import assert from "node:assert/strict";
import { extractTaskFrame, isDelegatedMessage, isCheckpointMessage, toolQuestion } from "../../core/need/task-frame.mjs";

test("long brief keeps the goal and the final ask, not the first 160 characters", () => {
  const text = "Phase 5.9.3 生产只读事件 Worker Shadow 实现。\n背景：memory_ops/event_worker.py 是 Phase 5.8.5 隔离执行器，不能直接用。\n" + "背景说明。".repeat(80) + "\n必须只读，不得修改生产记忆。\n请交付一份 concise 总结，包含文件、SHA、测试结果、指标和限制。";
  const f = extractTaskFrame(text);
  assert.match(f.goal, /Phase 5\.9\.3/);
  assert.match(f.ask, /总结/);
  assert.match(f.question, /总结/);
  assert.ok(f.question.length <= 600);
  assert.equal(f.constraints.length >= 1, true);
});

test("an explicit question wins over a trailing answer instruction", () => {
  const f = extractTaskFrame("recallMaxTokens 最多可以设多少？必须根据项目记忆回答，只回答数字。");
  assert.match(f.ask, /recallMaxTokens/);
  assert.match(f.question, /recallMaxTokens/);
});

test("a question after a colon is separated from the instruction prefix", () => {
  const f = extractTaskFrame("先调用 working_directory 工具查看当前目录，然后再回答：配置回读 timeout 的值是多少？只回答数字。");
  assert.match(f.question, /配置回读 timeout/);
  assert.doesNotMatch(f.question, /working_directory/);
});

test("delegated subagent briefs are not user tasks", () => {
  assert.equal(isDelegatedMessage("你是 Phase 5.9.1 的实现 subagent（独立工作区）。"), true);
  assert.equal(isDelegatedMessage("检查 subagent 的调度实现"), false);
});

test("checkpoint envelopes are not tasks", () => {
  assert.equal(isCheckpointMessage("[dsh-mnemon:delegated review] Bounded completed checkpoint"), true);
  assert.equal(isCheckpointMessage("分析这个失败的原因"), false);
});

test("tool question includes the failure detail", () => {
  const q = toolQuestion({ taskSummary: "修 COM15", tool: "pwsh", args: "{\"command\":\"x\"}", detail: "cannot open COM15: access denied", outcome: "error" });
  assert.match(q, /COM15/);
  assert.match(q, /修 COM15/);
});