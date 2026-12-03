import test from "node:test";
import assert from "node:assert/strict";
import { assessGapCoverage, necessityGate } from "../../core/select/necessity.mjs";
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

test("the focus attribute can satisfy entity matching without the context label", () => {
  const cfg = makeConfig({ select: { grounding: true } });
  const need = makeNeed({
    question: "配置回读 timeout 的值是多少？",
    entities: ["配置回读"],
    structure: { focus: "timeout", requiredAttribute: "parameter" },
    gap: { type: "parameter", description: "timeout" }
  });
  const fact = makeFact({
    statement: "`timeout` 900 → 300，重试 1 → 2。",
    answersGap: ["parameter"],
    entities: ["重试"]
  });
  const gate = necessityGate({ need, facts: [fact], config: cfg });
  assert.equal(gate.ok, true);
  assert.equal(gate.covered[0].method, "declared");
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

test("a tool-result error carries task entities and passes the gate without lexical overlap", () => {
  const fact = {
    id: "Fx1", nativeId: "F006", statement: "COM15 打开失败的常见原因是串口被另一个进程占用。",
    answersGap: ["failure_cause"], entities: ["COM15"], tags: ["结论"], evidenceLevels: ["verified"],
    evidenceStatus: "verified", conditions: [], exceptions: [], relations: [], requires: [],
    sourceUri: "viking://user/admin/memories/topics/openviking/x.md", scopeUri: "viking://user/admin/memories/topics/test-project/",
    docRevision: "d1", negation: false, hedge: false
  };
  const need = makeNeed({
    question: "[stderr] Exception: cannot open COM15: access denied",
    entities: ["COM15"], gap: { type: "failure_cause" },
    source: { type: "tool-result", tool: "pwsh" }, blocking: true
  });
  const gate = assessGapCoverage({ need, facts: [fact], config: makeConfig({ select: { grounding: true } }) });
  assert.equal(gate.ok, true);
  assert.equal(gate.covered[0].fact.id, "Fx1");

  const userNeed = makeNeed({ question: "[stderr] Exception: cannot open COM15: access denied", entities: ["COM15"], gap: { type: "failure_cause" } });
  const strictGate = assessGapCoverage({ need: userNeed, facts: [fact], config: makeConfig({ select: { grounding: true } }) });
  assert.equal(strictGate.ok, false, "a user question still needs lexical relevance");
});

test("a default-parameter need skips the lexical floor but keeps grounding", () => {
  const need = makeNeed({
    kind: "knowledge",
    question: "运行 device-cli.cmd flash 把固件刷入设备，使用默认超时。",
    entities: ["device-cli.cmd", "flash"],
    gap: { type: "parameter", description: "default timeout" },
    structure: { focus: "timeout", requiredAttribute: "timeout", conditions: [], defaultParameter: true },
    source: { type: "user-message" }
  });
  const fact = makeFact({
    statement: "2026-11-20 起设备 flash 的 timeout 参数必须为 300 秒，900 秒会被拒绝。",
    answersGap: ["parameter"], entities: ["flash", "timeout"], evidenceLevel: "verified"
  });
  const gate = assessGapCoverage({ need, facts: [fact], config: makeConfig({ select: { grounding: true } }) });
  assert.equal(gate.ok, true);
  assert.equal(gate.covered[0].method, "declared");
});
