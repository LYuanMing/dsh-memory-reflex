import test from "node:test";
import assert from "node:assert/strict";
import { necessityGate } from "../../core/select/necessity.mjs";
import { makeConfig, makeFact, makeNeed } from "../helpers.mjs";

const config = makeConfig();

test("K=0 abstains even with verified, blocking, novel facts", () => {
  const need = makeNeed({ gap: { type: "failure_cause", description: "flash failed" } });
  const fact = makeFact({ statement: "固件 v1.4 需要串口 COM15。", answersGap: ["version", "parameter"], evidenceLevel: "verified" });
  const gate = necessityGate({ need, facts: [fact], config });
  assert.equal(gate.ok, false);
  assert.equal(gate.reason, "gap_not_covered");
});

test("covering fact passes", () => {
  const need = makeNeed({ gap: { type: "failure_cause", description: "flash failed" } });
  const fact = makeFact({ statement: "烧录失败原因是串口 COM15 未释放，串口条件需要先复位。", answersGap: ["failure_cause"], entities: ["COM15"] });
  const gate = necessityGate({ need, facts: [fact], config });
  assert.equal(gate.ok, true);
});


test("strict coverage rejects a keyword-only gap match", () => {
  const cfg = makeConfig({ select: { coverageMode: "strict" } });
  const need = makeNeed({ question: "BS21E 的版本是什么", entities: ["BS21E"], gap: { type: "version", description: "version" } });
  const fact = makeFact({
    statement: "BS21E 的文档提到版本管理。",
    answersGap: ["version"], entities: ["BS21E"]
  });
  const gate = necessityGate({ need, facts: [fact], config: cfg });
  assert.equal(gate.ok, false);
  assert.equal(gate.rejected[0].reason, "coverage_unverified");
});

test("strict coverage accepts a version token in the entity's clause", () => {
  const cfg = makeConfig({ select: { coverageMode: "strict" } });
  const need = makeNeed({ question: "BS21E 的版本是什么", entities: ["BS21E"], gap: { type: "version", description: "version" } });
  const fact = makeFact({
    statement: "BS21E 固件版本为 v1.4。",
    answersGap: ["version"], entities: ["BS21E"]
  });
  const gate = necessityGate({ need, facts: [fact], config: cfg });
  assert.equal(gate.ok, true);
  assert.equal(gate.covered[0].method, "rule:version");
});

test("strict coverage keeps a version literal in a different clause from passing", () => {
  const cfg = makeConfig({ select: { coverageMode: "strict" } });
  const need = makeNeed({ question: "DSHarness 对应哪个版本", entities: ["DSHarness"], gap: { type: "version", description: "version" } });
  const fact = makeFact({
    statement: "解包 DSHarness 资源；已安装插件 @openviking/dsh-memory-plugin@0.5.42。",
    answersGap: ["version"], entities: ["DSHarness", "0.5.42"]
  });
  const gate = necessityGate({ need, facts: [fact], config: cfg });
  assert.equal(gate.ok, false);
});

test("grounding admits an explicit parameter binding without answersGap metadata", () => {
  const cfg = makeConfig({ select: { grounding: true } });
  const need = makeNeed({ question: "配置项 timeoutMs 的取值或限制是什么？", entities: ["timeoutMs"], gap: { type: "parameter", description: "parameter" } });
  const fact = makeFact({ statement: "`timeoutMs=30000`：doctor 显示 request timeout。", answersGap: [], entities: ["timeoutMs"] });
  const gate = necessityGate({ need, facts: [fact], config: cfg });
  assert.equal(gate.ok, true);
  assert.equal(gate.covered[0].method, "grounded:parameter");
});

test("grounding admits a failure cause without answersGap metadata", () => {
  const cfg = makeConfig({ select: { grounding: true } });
  const need = makeNeed({ question: "只改 topics.yaml 为什么无法阻止重复内容？", entities: ["topics.yaml"], gap: { type: "failure_cause", description: "failure" } });
  const fact = makeFact({ statement: "用户要求除改 topics.yaml 外同时调整提取规则，因为只改 topics.yaml 无法阻止其他记忆类型独立提取重复内容。", answersGap: [], entities: ["topics.yaml"] });
  const gate = necessityGate({ need, facts: [fact], config: cfg });
  assert.equal(gate.ok, true);
  assert.equal(gate.covered[0].method, "grounded:failure_cause");
});

test("entity mismatch blocks coverage", () => {
  const need = makeNeed({ entities: ["BS21E"], gap: { type: "condition", description: "x" } });
  const fact = makeFact({ statement: "固件 v1.4 需要串口 COM15。", answersGap: ["condition"], entities: ["COM15"] });
  const gate = necessityGate({ need, facts: [fact], config });
  assert.equal(gate.ok, false);
});


test("abstention audit records candidate ids for replay", () => {
  const need = makeNeed({ question: "未知实体 ZZZ 的版本是什么", entities: ["ZZZ"], gap: { type: "version", description: "version" } });
  const fact = makeFact({ id: "Ftest-candidate", statement: "BS21E 固件版本为 v1.4。", answersGap: ["version"], entities: ["BS21E"] });
  const events = [];
  necessityGate({ need, facts: [fact], config, logger: (kind, data) => events.push({ kind, data }) });
  assert.equal(events[0].kind, "abstain_no_gap_coverage");
  assert.deepEqual(events[0].data.candidateIds, ["Ftest-candidate"]);
});
