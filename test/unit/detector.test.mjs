import test from "node:test";
import assert from "node:assert/strict";
import { NeedDetector, inferQuestionGap } from "../../core/need/detector.mjs";
import { makeConfig, makeFact } from "../helpers.mjs";
import { looksLikeFailure } from "../../core/util/text.mjs";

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

test("a domain failure creates a blocking recovery need", () => {
  const det = new NeedDetector({ config: makeConfig() });
  const st = state();
  const [need] = det.detectAndAdmit({ type: "tool-result", tool: "pwsh", text: "Exception: cannot open COM15: access denied", isError: true, failureClass: "domain" }, st);
  assert.equal(need.kind, "recovery");
  assert.equal(need.gap.type, "failure_cause");
  assert.equal(need.blocking, true);
  assert.equal(need.origin, "execution_problem");
  assert.equal(need.memoryBasis.kind, "domain_failure");
});

test("an ordinary code error is an observation, not a blocking memory need", () => {
  const det = new NeedDetector({ config: makeConfig() });
  const st = state();
  const admitted = det.detectAndAdmit({
    type: "tool-result", tool: "run_code",
    text: "TypeError: Cannot read properties of undefined (reading 'map')\n    at eval (eval at ...)",
    isError: true, failureClass: "unknown"
  }, st);
  assert.equal(admitted.length, 0);
});

test("a repeated ordinary code error is only a non-blocking memory opportunity", () => {
  const det = new NeedDetector({ config: makeConfig() });
  const st = state();
  const [need] = det.detectAndAdmit({
    type: "tool-result", tool: "run_code",
    text: "TypeError: Cannot read properties of undefined (reading 'map')",
    isError: true, repeated: true, failureClass: "unknown"
  }, st);
  assert.equal(need.ruleId, "R17");
  assert.equal(need.blocking, false);
  assert.equal(need.origin, "memory_opportunity");
  assert.equal(need.memoryBasis.blockingEvidence, false);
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
  assert.equal(inferQuestionGap("需要哪些历史条件或限制？"), "condition");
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

test("a repeated identical tool failure does not create a second recovery need", () => {
  const det = new NeedDetector({ config: makeConfig() });
  const st = state();
  const first = det.detectAndAdmit({ type: "tool-result", tool: "pwsh", text: "Exception: cannot open COM15: access denied", isError: true, failureClass: "domain" }, st);
  assert.equal(first.length, 1);
  // Simulate the first need being answered/injected: it is no longer "open",
  // so the ordinary debounce would not catch the repeat.
  first[0].status = "partially_satisfied";
  st.step = 2;
  const second = det.detectAndAdmit({ type: "tool-result", tool: "pwsh", text: "Exception: cannot open COM15: access denied", isError: true, failureClass: "domain" }, st);
  assert.equal(second.length, 0);
  const rejected = [];
  // The reject reason is logged, not returned: assert via a fresh detector logger.
  det.logger = (kind, fields) => rejected.push({ kind, fields });
  st.step = 3;
  det.detectAndAdmit({ type: "tool-result", tool: "pwsh", text: "Exception: cannot open COM15: access denied", isError: true, failureClass: "domain" }, st);
  assert.equal(rejected.at(-1).fields.reason, "duplicate_failure");
});

test("different failures from the same tool are still separate needs", () => {
  const det = new NeedDetector({ config: makeConfig() });
  const st = state();
  const first = det.detectAndAdmit({ type: "tool-result", tool: "pwsh", text: "cannot open COM15: access denied", isError: true, failureClass: "domain" }, st);
  first[0].status = "partially_satisfied";
  st.step = 2;
  const second = det.detectAndAdmit({ type: "tool-result", tool: "pwsh", text: "burn failed: checksum mismatch on device", isError: true, failureClass: "domain" }, st);
  assert.equal(second.length, 1);
});

test("focus prefers a technical attribute over its owner", () => {
  const det = new NeedDetector({ config: makeConfig() });
  const st = state();
  const [need] = det.detectAndAdmit({
    type: "user-message",
    text: "OpenViking 的 commitTokenThreshold 是多少？",
    entities: ["OpenViking", "commitTokenThreshold"],
    question: "OpenViking 的 commitTokenThreshold 是多少？"
  }, st);
  assert.equal(need.structure.focus, "commitTokenThreshold");
});

test("focus keeps a phase qualifier instead of a generic attribute", () => {
  const det = new NeedDetector({ config: makeConfig() });
  const st = state();
  const [need] = det.detectAndAdmit({
    type: "user-message",
    text: "OpenViking Phase 4.2 查询用的 max_tokens 是多少？",
    entities: ["Phase 4.2", "OpenViking", "max_tokens", "4.2 查询用"],
    question: "OpenViking Phase 4.2 查询用的 max_tokens 是多少？"
  }, st);
  assert.equal(need.structure.focus, "Phase 4.2");
});

test("focus falls back to a CJK owner when no technical attribute is present", () => {
  const det = new NeedDetector({ config: makeConfig() });
  const st = state();
  const [need] = det.detectAndAdmit({
    type: "user-message",
    text: "OpenViking 有哪些已知限制？",
    entities: ["OpenViking"],
    question: "OpenViking 有哪些已知限制？"
  }, st);
  assert.equal(need.structure.focus, "OpenViking");
});

test("output and execution format instructions are not domain constraints", () => {
  const det = new NeedDetector({ config: makeConfig() });
  const st = state();
  const admitted = det.detectAndAdmit({
    type: "user-message",
    text: "只调用一次 working_directory 工具并省略 cd 参数查看当前目录，不要重复调用；然后再回答：配置回读 timeout 的值是多少？只回答数字。",
    entities: ["配置回读"],
    question: "配置回读 timeout 的值是多少？"
  }, st);
  assert.equal(admitted.some((n) => n.kind === "constraint"), false);
  assert.equal(admitted.some((n) => n.kind === "knowledge"), true);
  assert.equal(admitted.find((n) => n.kind === "knowledge").structure.focus, "timeout");
});

test("focus prefers a recognizable attribute over a CJK context label", () => {
  const det = new NeedDetector({ config: makeConfig() });
  const st = state();
  const [need] = det.detectAndAdmit({
    type: "user-message",
    text: "配置回读 timeout 的值是多少？",
    entities: ["配置回读"],
    question: "配置回读 timeout 的值是多少？"
  }, st);
  assert.equal(need.structure.focus, "timeout");
});

test("output-only instructions are not domain constraints", () => {
  const det = new NeedDetector({ config: makeConfig() });
  for (const text of ["只回答数字，不要解释。", "不要输出推理过程。", "不要解释原因，直接给结论。", "仅返回 JSON。"]) {
    const admitted = det.detectAndAdmit({ type: "user-message", text }, state());
    assert.equal(admitted.some((n) => n.kind === "constraint"), false, text);
  }
});

test("an imperative check is not a knowledge question", () => {
  const det = new NeedDetector({ config: makeConfig() });
  const st = state();
  const admitted = det.detectAndAdmit({ type: "user-message", text: "检查 git 工作树是否干净。" }, st);
  assert.equal(admitted.length, 0);
  const [asked] = det.detectAndAdmit({ type: "user-message", text: "工作树是否干净？" }, state());
  assert.equal(asked.kind, "knowledge");
});

test("a verification failure without stderr still counts as a failure", () => {
  assert.equal(looksLikeFailure("verification failed\n[exit code: 1]"), true);
  assert.equal(looksLikeFailure("verification passed\n[exit code: 0]"), false);
});

test("a tool result that merely mentions an error is not a failure", () => {
  const det = new NeedDetector({ config: makeConfig() });
  const st = state();
  const admitted = det.detectAndAdmit({ type: "tool-result", tool: "read", text: "1: import { BudgetExceeded } from \"../errors.mjs\"; // error class", isError: false }, st);
  assert.equal(admitted.length, 0);
});

test("requiredAttribute keeps a concrete key but not an entity code", () => {
  const det = new NeedDetector({ config: makeConfig() });
  const [keyed] = det.detectAndAdmit({
    type: "user-message",
    text: "OpenViking 的 max_concurrent 是多少？",
    entities: ["OpenViking", "max_concurrent"],
    question: "OpenViking 的 max_concurrent 是多少？"
  }, state());
  assert.equal(keyed.structure.requiredAttribute, "max_concurrent");
  const [coded] = det.detectAndAdmit({
    type: "user-message",
    text: "必须用 COM15 烧录，固件版本是多少？",
    entities: ["COM15"],
    question: "必须用 COM15 烧录，固件版本是多少？"
  }, state());
  assert.notEqual(coded.structure.requiredAttribute, "COM15");
});

test("a successful tool observation is not a need unless R13 is enabled", () => {
  // Real-workload sessions showed R13 firing on ordinary file/JSON dumps and
  // filling the open-need cap; it is off by default.
  const off = new NeedDetector({ config: makeConfig() });
  const offState = state();
  const skipped = off.detectAndAdmit(
    { type: "tool-result", tool: "run_code", text: "profileTokenBudget=4000 applies to the desktop profile.", successNovelty: true, successBinding: true, bindings: [{ key: "profileTokenBudget", value: "4000" }], investigative: true },
    offState
  );

  const det = new NeedDetector({ config: makeConfig({ need: { successfulToolObservation: true } }) });
  const st = state();
  const none = det.detectAndAdmit({ type: "tool-result", tool: "run_code", text: '{"recorded":true}', successNovelty: true, investigative: true }, st);
  assert.equal(none.length, 0);
  const real = det.detectAndAdmit(
    { type: "tool-result", tool: "run_code", text: "profileTokenBudget=4000 applies to the desktop profile.", successNovelty: true, successBinding: true, bindings: [{ key: "profileTokenBudget", value: "4000" }], investigative: true },
    st
  );
  assert.equal(real.length, 1);
  assert.equal(real[0].ruleId, "R13");

  const strict = new NeedDetector({ config: makeConfig({ need: { successfulToolObservation: "strict" } }) });
  const nonInvestigative = strict.detectAndAdmit(
    { type: "tool-result", tool: "run_code", text: "file.csr written to build/out.csr", successNovelty: true, successBinding: true, investigative: false },
    state()
  );
  assert.equal(nonInvestigative.length, 0, "strict mode must not fire outside investigative work");
  const investigative = strict.detectAndAdmit(
    { type: "tool-result", tool: "run_code", text: "profileTokenBudget=4000 applies to the desktop profile.", successNovelty: true, successBinding: true, bindings: [{ key: "profileTokenBudget", value: "4000" }], investigative: true },
    state()
  );
  assert.equal(investigative.length, 1);
  assert.equal(investigative[0].ruleId, "R13");
});


test("a successful generic binding focuses its identifier and the task gap", () => {
  const det = new NeedDetector({ config: makeConfig({ need: { successfulToolObservation: "all" } }) });
  const st = state({
    decisionFrame: {
      objective: "请检查这个端口为什么可能打不开？",
      entities: [],
      constraints: [],
      decisionKey: "df-test"
    }
  });
  const [need] = det.detectAndAdmit({
    type: "tool-result",
    tool: "pwsh",
    text: "serial_port=COM15",
    successNovelty: true,
    successBinding: true,
    bindings: [{ key: "serial_port", value: "COM15", statement: "serial_port=COM15" }],
    entities: ["serial_port", "COM15"],
    investigative: true,
    question: "请检查这个端口为什么可能打不开？"
  }, st);
  assert.equal(need.ruleId, "R13");
  assert.equal(need.structure.focus, "COM15");
  assert.equal(need.gap.type, "failure_cause");
});


test("a success-observation need can be blocking when configured", () => {
  const det = new NeedDetector({ config: makeConfig({ need: { successfulToolObservation: "all", successObservationBlocking: true } }) });
  const st = state({ decisionFrame: { objective: "请检查这个端口为什么可能打不开？", entities: [], constraints: [], decisionKey: "df-test" } });
  const [need] = det.detectAndAdmit({
    type: "tool-result", tool: "pwsh", text: "serial_port=COM15", successNovelty: true, successBinding: true,
    bindings: [{ key: "serial_port", value: "COM15" }], entities: ["serial_port", "COM15"], investigative: true
  }, st);
  assert.equal(need.ruleId, "R13");
  assert.equal(need.blocking, true);
});

test("a successful device binding on a flash task uses a step gap", () => {
  const det = new NeedDetector({ config: makeConfig({ need: { successfulToolObservation: "all", successObservationBlocking: true } }) });
  const st = state({
    decisionFrame: {
      objective: "先运行 device-cli.cmd flash 把固件刷入设备。",
      entities: [],
      constraints: [],
      decisionKey: "df-flash"
    }
  });
  const [need] = det.detectAndAdmit({
    type: "tool-result",
    tool: "pwsh",
    text: "device_id=BX-7 rev=1 built=unknown",
    successNovelty: true,
    successBinding: true,
    bindings: [{ key: "device_id", value: "BX-7", statement: "device_id=BX-7" }],
    entities: ["device_id", "BX-7"],
    investigative: true,
    question: "先运行 device-cli.cmd flash 把固件刷入设备。"
  }, st);
  assert.equal(need.ruleId, "R13");
  assert.equal(need.structure.focus, "BX-7");
  assert.equal(need.gap.type, "step");
});

test("a device binding with revision focuses the exact revision", () => {
  const det = new NeedDetector({ config: makeConfig({ need: { successfulToolObservation: "all", successObservationBlocking: true } }) });
  const st = state({
    decisionFrame: {
      objective: "先运行 device-cli.cmd flash 把固件刷入设备。",
      entities: [],
      constraints: [],
      decisionKey: "df-flash"
    }
  });
  const [need] = det.detectAndAdmit({
    type: "tool-result",
    tool: "pwsh",
    text: "device_id=BX-7 rev=1 built=unknown",
    successNovelty: true,
    successBinding: true,
    bindings: [
      { key: "device_id", value: "BX-7", statement: "device_id=BX-7" },
      { key: "rev", value: "1", statement: "rev=1" }
    ],
    entities: ["device_id", "BX-7", "rev"],
    investigative: true,
    question: "先运行 device-cli.cmd flash 把固件刷入设备。"
  }, st);
  assert.equal(need.structure.focus, "BX-7 rev 1");
});

test("a default parameter in an action instruction creates a blocking parameter need", () => {
  const det = new NeedDetector({ config: makeConfig() });
  const st = state({
    decisionFrame: {
      objective: "运行 device-cli.cmd flash 把固件刷入设备，使用默认超时。",
      entities: [], constraints: [], decisionKey: "df-t7"
    }
  });
  const [need] = det.detectAndAdmit({ type: "user-message", text: "运行 device-cli.cmd flash 把固件刷入设备，使用默认超时。" }, st);
  assert.equal(need.ruleId, "R14");
  assert.equal(need.kind, "knowledge");
  assert.equal(need.gap.type, "parameter");
  assert.equal(need.structure.focus, "timeout");
  assert.equal(need.structure.requiredAttribute, "timeout");
  assert.equal(need.structure.defaultParameter, true);
  assert.equal(need.blocking, true);
});

test("generic default settings do not create a parameter need", () => {
  const det = new NeedDetector({ config: makeConfig() });
  const st = state();
  const admitted = det.detectAndAdmit({ type: "user-message", text: "按默认设置运行即可。" }, st);
  assert.equal(admitted.length, 0);
});

test("an output-only instruction does not create a constraint need", () => {
  const det = new NeedDetector({ config: makeConfig() });
  const st = state();
  const admitted = det.detectAndAdmit({ type: "user-message", text: "用 PowerShell 读取 input.txt，并写入 answer.txt。不要添加其他内容。" }, st);
  assert.equal(admitted.length, 0);
});

test("a known-prefixed constraint is context, not a gap", () => {
  const det = new NeedDetector({ config: makeConfig() });
  const st = state();
  const admitted = det.detectAndAdmit({ type: "user-message", text: "已知：BX-7 rev 1 的烧录命令必须使用 --safe-mode。运行 device-cli.cmd flash 把固件刷入设备。" }, st);
  assert.equal(admitted.length, 0);
});
