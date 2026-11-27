import test from "node:test";
import assert from "node:assert/strict";
import { evaluateUsage, FeedbackRecorder } from "../../core/feedback/signals.mjs";

const fact = { id: "F001", nativeId: "F001", statement: "固件 v1.4 需要串口 COM15。", entities: ["COM15"] };
const record = (over = {}) => ({ id: "i1", needId: "n1", step: 1, tokens: 100, facts: [fact], ...over });

test("direct fact id wins over phrase and entity", () => {
  const v = evaluateUsage({ record: record(), text: "按 F001，使用 COM15", step: 2 });
  assert.equal(v.signal, "direct");
  assert.deepEqual(v.used, ["F001"]);
});

test("phrase and entity signals are weaker", () => {
  assert.equal(evaluateUsage({ record: record(), text: "固件 v1.4 需要串口 COM15。", step: 2 }).signal, "phrase");
  assert.equal(evaluateUsage({ record: record(), text: "run", toolArgs: "flash COM15", step: 2 }).signal, "entity");
});

test("no signal is deferred and stale is negative", () => {
  assert.equal(evaluateUsage({ record: record(), text: "无关内容", step: 2 }).signal, "none");
  assert.equal(evaluateUsage({ record: record(), text: "无关内容", step: 9 }).suspectedUnused, true);
});

test("recorder writes one verdict per injection and ignores shadow records", () => {
  const rows = [];
  const r = new FeedbackRecorder({ logger: (k, row) => rows.push([k, row]) });
  const state = { sessionId: "s", injections: new Map([["i1", record()]]) };
  r.observe({ state, text: "F001", step: 2 });
  r.observe({ state, text: "F001 again", step: 3 });
  assert.equal(rows.length, 1);
  assert.equal(state.injections.get("i1").feedback.signal, "direct");
  r.finalizeStale({ state, step: 10 });
  assert.equal(rows.length, 1, "finalized injection is not written twice");
});
