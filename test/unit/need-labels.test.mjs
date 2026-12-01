import test from "node:test";
import assert from "node:assert/strict";
import { labelNeedPoint, summarizeNeedDetection } from "../../eval/lib/need-labels.mjs";

test("labels questions, constraints, corrections and history as needs", () => {
  assert.equal(labelNeedPoint({ type: "user-message", text: "max_concurrent 的默认值是多少？" }).need, true);
  assert.equal(labelNeedPoint({ type: "user-message", text: "必须使用 1934 端口" }).need, true);
  assert.equal(labelNeedPoint({ type: "user-message", text: "不对，应该是 300" }).need, true);
  assert.equal(labelNeedPoint({ type: "user-message", text: "上次那个结论是什么" }).need, true);
});

test("does not label format instructions, acknowledgements or delegated messages", () => {
  assert.equal(labelNeedPoint({ type: "user-message", text: "只回答数字" }).need, false);
  assert.equal(labelNeedPoint({ type: "user-message", text: "好的" }).need, false);
  assert.equal(labelNeedPoint({ type: "user-message", text: "之前查一下配置" , delegated: true }).need, false);
});

test("tool results need labels only for failures or investigative success", () => {
  assert.equal(labelNeedPoint({ type: "tool-result", text: "boom", isError: true }).need, true);
  assert.equal(labelNeedPoint({ type: "tool-result", text: "error: not found", isError: false }).need, false);
  assert.equal(labelNeedPoint({ type: "tool-result", text: "ok", investigative: true, repeated: false }).need, false);
});

test("summarizeNeedDetection computes precision, recall and by-type counts", () => {
  const summary = summarizeNeedDetection([
    { type: "user-message", label: true, predicted: true },
    { type: "user-message", label: true, predicted: false },
    { type: "tool-result", label: false, predicted: true },
    { type: "tool-result", label: false, predicted: false }
  ]);
  assert.equal(summary.tp, 1);
  assert.equal(summary.fp, 1);
  assert.equal(summary.fn, 1);
  assert.equal(summary.tn, 1);
  assert.equal(summary.precision, 0.5);
  assert.equal(summary.recall, 0.5);
  assert.equal(summary.byType["user-message"].recall, 0.5);
});
