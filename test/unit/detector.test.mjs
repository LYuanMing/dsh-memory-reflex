import test from "node:test";
import assert from "node:assert/strict";
import { NeedDetector, inferQuestionGap } from "../../core/need/detector.mjs";
import { makeConfig, makeFact } from "../helpers.mjs";

let n = 0;
function state(overrides = {}) {
  return {
    needs: new Map(),
    facts: new Map(),
    injections: new Map(),
    step: 1,
    epoch: 0,
    turn: 1,
    turnNewNeeds: 0,
    nextId: (p) => p + "-" + (++n),
    ...overrides
  };
}

test("tool error creates a blocking recovery need", () => {
  const det = new NeedDetector({ config: makeConfig() });
  const st = state();
  const [need] = det.detectAndAdmit({ type: "tool-result", text: "ENOENT: flash tool missing", isError: true }, st);
  assert.equal(need.kind, "recovery");
  assert.equal(need.gap.type, "failure_cause");
  assert.equal(need.blocking, true);
});

test("constraint words create a constraint need", () => {
  const det = new NeedDetector({ config: makeConfig() });
  const st = state();
  const [need] = det.detectAndAdmit({ type: "user-message", text: "必须用 COM15 烧录，不能换口" }, st);
  assert.equal(need.kind, "constraint");
  assert.equal(need.blocking, true);
});

test("known facts suppress knowledge novelty", () => {
  const det = new NeedDetector({ config: makeConfig() });
  const st = state();
  st.facts.set("F001", makeFact({ statement: "固件 v1.4 需要串口 COM15。" }));
  const admitted = det.detectAndAdmit({ type: "user-message", text: "固件 v1.4 需要串口 COM15 吗？" }, st);
  assert.equal(admitted.some((x) => x.kind === "knowledge"), false);
});

test("debounce prevents the same need within 3 steps", () => {
  const det = new NeedDetector({ config: makeConfig() });
  const st = state();
  const first = det.detectAndAdmit({ type: "user-message", text: "上次的版本是什么？" }, st);
  assert.equal(first.length, 1);
  st.step = 2;
  const second = det.detectAndAdmit({ type: "user-message", text: "上次的版本是什么？" }, st);
  assert.equal(second.length, 0);
  st.step = 6;
  const third = det.detectAndAdmit({ type: "user-message", text: "上次的版本是什么？" }, st);
  assert.equal(third.length, 1);
});

test("question shape sets the knowledge gap", () => {
  const det = new NeedDetector({ config: makeConfig() });
  const st = state();
  const [need] = det.detectAndAdmit({ type: "user-message", text: "DSHarness 对应哪个版本？" }, st);
  assert.equal(need.gap.type, "version");
  assert.equal(inferQuestionGap("在什么条件下覆盖成立？"), "condition");
  assert.equal(inferQuestionGap("Agent 的操作步骤是什么？"), "step");
  assert.equal(inferQuestionGap("JSON 的取值或限制是什么？"), "parameter");
  assert.equal(inferQuestionGap("只改 topics.yaml 为什么无法阻止重复内容？"), "failure_cause");
});

test("non-blocking needs are throttled per turn", () => {
  const det = new NeedDetector({ config: makeConfig() });
  const st = state();
  for (let i = 0; i < 4; i++) {
    const r = det.detectAndAdmit({ type: "user-message", text: "问题" + i + "是什么？" }, st);
    st.turnNewNeeds += r.length;
  }
  const r = det.detectAndAdmit({ type: "user-message", text: "第五个问题是什么？" }, st);
  assert.equal(r.length, 0);
});
