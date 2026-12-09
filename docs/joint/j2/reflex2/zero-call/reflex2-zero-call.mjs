import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { MemoryReflexApp } from "../../../../../core/runtime/app.mjs";
import { normalizeConfig } from "../../../../../core/config/schema.mjs";

const ROOT = "D:/OpenVikingData/dsh-memory-reflex";
const OUT = ROOT + "/docs/joint/j2/reflex2/zero-call";
const WORK = "D:/OpenVikingData/_work/reflex2-zero-call";
const CAPTURE = OUT + "/captures";
fs.rmSync(WORK, { recursive: true, force: true });
fs.mkdirSync(WORK, { recursive: true });
fs.mkdirSync(CAPTURE, { recursive: true });

const sha = (value) => createHash("sha256").update(value).digest("hex");
const basicFact = {
  id: "FREF2-002",
  nativeId: "FREF2-002",
  revision: "r1",
  statement: "固件 v1.4 需要串口 COM15。",
  tags: ["已验证"],
  evidenceLevel: "verified",
  evidenceLevels: ["verified"],
  evidenceStatus: "verified",
  conditions: [],
  exceptions: [],
  answersGap: ["version", "parameter"],
  entities: ["v1.4", "COM15"],
  relations: [],
  requires: [],
  sourceUri: "viking://user/admin/memories/topics/test-project/device.md",
  scopeUri: "viking://user/admin/memories/topics/test-project/",
  docRevision: "d1",
  negation: false,
  hedge: false,
  fetchedAt: Date.now()
};
const fact = {
  id: "FREF2-001",
  nativeId: "FREF2-001",
  revision: "r1",
  statement: "HI2821 的射频由协议核管理，应用核通过 EM 描述符发送；TX 固定网格为 40.8349 ms，RX 每次 admission 最多交付一帧，因此不能由应用选择精确发送时刻。",
  tags: ["已验证"],
  evidenceLevel: "verified",
  evidenceLevels: ["verified"],
  evidenceStatus: "verified",
  conditions: [],
  exceptions: [],
  answersGap: ["definition", "parameter", "condition", "version"],
  entities: ["HI2821", "TSCH", "EM"],
  relations: [],
  requires: [],
  sourceUri: "viking://user/admin/memories/topics/test-project/rf.md",
  scopeUri: "viking://user/admin/memories/topics/test-project/",
  docRevision: "d1",
  negation: false,
  hedge: false,
  fetchedAt: Date.now()
};

function makeApp({ docs = [fact], mode = "active", audit = "audit" } = {}) {
  const dir = WORK + "/" + audit;
  fs.mkdirSync(dir, { recursive: true });
  return new MemoryReflexApp({ get: () => null }, normalizeConfig({
    mode,
    runtimeInjection: { enabled: true, defaultEnabled: true },
    scope: { project: "test-project", scopeUri: "viking://user/admin/memories/topics/test-project/" },
    retrieval: { route: "find", factIndex: { enabled: false } },
    select: { grounding: false },
    reflex2: { enabled: true },
    audit: { dir },
    shadow: { logPath: dir + "/shadow.jsonl" }
  }), {
    router: {
      recall: async () => ({ route: "B", items: [{ uri: fact.sourceUri }], documents: [{ parsed: { facts: docs } }], errors: [], degraded: false })
    }
  });
}

const agent = { id: "zero-session", session: { id: "zero-session" } };
const user = (text) => ({ id: "u-" + sha(text).slice(0, 8), role: "user", source: { kind: "user" }, content: [{ type: "text", text }] });
const wait = (ms = 120) => new Promise((resolve) => setTimeout(resolve, ms));
const serialized = (decision) => JSON.stringify({ model: "mock-agent", messages: decision.messages ?? [] }, null, 2);
const hasReflex = (decision) => JSON.stringify(decision.messages ?? []).includes("<memory-reflex");

const results = { schema: "reflex2.zero-call.v1", at: new Date().toISOString(), scenarios: {} };

async function taskStart() {
  const app = makeApp({ audit: "task-start" });
  await app.onAgentCreated(agent, "test");
  const prompt = "调查 HI2821 的射频能力，分析它能否支持 TSCH 协议。";
  const step1 = await app.onPreStep({ agent, turn: 1, step: 1, messages: [user(prompt)] }, { kind: "enter", messages: [user(prompt)] });
  await wait();
  const step2 = await app.onPreStep({ agent, turn: 1, step: 2, messages: [] }, { kind: "enter", messages: [] });
  const state = app.store.get(agent.id);
  const request = serialized(step2);
  const requestPath = CAPTURE + "/task-start.request.json";
  fs.writeFileSync(requestPath, request);
  const injectionMessage = (step2.messages ?? []).find((m) => m?.source?.kind === "plugin:dsh-memory-reflex");
  let statusAfterHeader = null;
  if (injectionMessage) {
    app.onSessionEvent({ id: agent.id }, { type: "user/message", seq: 20, surfaceOp: "append", data: { id: injectionMessage.id } });
    app.onSessionEvent({ id: agent.id }, { type: "request/header", seq: 21, data: {} });
    statusAfterHeader = app.runtimeStatus(agent.id).latest?.status ?? null;
  }
  const predictive = [...state.needs.values()].filter((need) => need.source?.kind === "predictive");
  results.scenarios.taskStart = {
    step1Injection: hasReflex(step1), step2Injection: hasReflex(step2),
    taskModel: state.taskModel.snapshot(),
    predictiveNeeds: predictive.map((need) => ({ id: need.id, kind: need.kind, gap: need.gap?.type, question: need.question })),
    pool: state.rollingPool.snapshot(),
    requestSha256: sha(request), requestPath,
    requestHasFact: request.includes("FREF2-001") && request.includes("<memory-reflex"),
    statusAfterHeader,
    runtimeStatus: app.runtimeStatus(agent.id)
  };
}

async function planChange() {
  const app = makeApp({ audit: "plan-change" });
  await app.onAgentCreated(agent, "test");
  const prompt = "调查 HI2821 的射频能力，分析它能否支持 TSCH 协议。";
  await app.onPreStep({ agent, turn: 1, step: 1, messages: [user(prompt)] }, { kind: "enter", messages: [user(prompt)] });
  app.onSessionEvent({ id: agent.id }, {
    type: "assistant/message", seq: 2,
    data: { message: { role: "assistant", content: [{ type: "text", text: "计划\n1. 阅读芯片手册\n2. 分析射频时序\n3. 测量 RX/TX 切换" }] } }
  });
  await wait();
  const step2 = await app.onPreStep({ agent, turn: 1, step: 2, messages: [] }, { kind: "enter", messages: [] });
  const state = app.store.get(agent.id);
  results.scenarios.planChange = {
    plan: state.taskModel.executionPlan,
    currentStep: state.taskModel.currentStep,
    predictiveNeeds: [...state.needs.values()].filter((need) => need.source?.kind === "predictive").map((need) => need.question),
    pool: state.rollingPool.stats(),
    step2Injection: hasReflex(step2),
    taskVersion: state.taskModel.version
  };
}

async function noMemoryControl() {
  const app = makeApp({ docs: [], audit: "no-memory" });
  await app.onAgentCreated(agent, "test");
  const prompt = "把 NOTES.txt 里的构建状态总结成一句话，不要猜。";
  const step1 = await app.onPreStep({ agent, turn: 1, step: 1, messages: [user(prompt)] }, { kind: "enter", messages: [user(prompt)] });
  await wait();
  const step2 = await app.onPreStep({ agent, turn: 1, step: 2, messages: [] }, { kind: "enter", messages: [] });
  const state = app.store.get(agent.id);
  results.scenarios.noMemoryControl = {
    step1Injection: hasReflex(step1), step2Injection: hasReflex(step2),
    requestMessages: (step2.messages ?? []).length,
    pool: state.rollingPool.snapshot().length,
    predictiveNeeds: [...state.needs.values()].filter((need) => need.source?.kind === "predictive").length,
    abstain: app.runtimeStatus(agent.id).latest?.abstainReason ?? null
  };
}

async function compaction({ retained, audit }) {
  const app = makeApp({ docs: [basicFact], audit });
  await app.onAgentCreated(agent, "test");
  const prompt = "必须用 COM15 烧录，固件版本是多少？";
  const step1 = await app.onPreStep({ agent, turn: 1, step: 1, messages: [user(prompt)] }, { kind: "enter", messages: [user(prompt)] });
  const injection = step1.messages?.[1];
  if (!injection) throw new Error("fixture did not inject on the first step");
  app.onSessionEvent({ id: agent.id }, { type: "user/message", seq: 9, surfaceOp: "append", data: { id: injection.id } });
  const summary = retained
    ? basicFact.statement + " 来源 " + basicFact.sourceUri
    : "这段摘要完全不包含固件串口相关的任何信息，只是压缩说明。";
  app.onSessionEvent({ id: agent.id }, { type: "compaction/start", seq: 30, data: { compactionId: audit, turn: 1 } });
  app.onSessionEvent({ id: agent.id }, {
    type: "compaction/summary", seq: 31,
    data: { compactionId: audit, summary: [{ type: "text", text: summary }], shadowedSeqs: [9], shadowedRange: { start: 20, end: 10 } }
  });
  app.onSessionEvent({ id: agent.id }, {
    type: "user/message", seq: 32, surfaceOp: { op: "replace", startSeq: 20, endSeq: 10 },
    sourceEventSeqs: [30, 31], data: { id: "checkpoint-" + audit }
  });
  app.onSessionEvent({ id: agent.id }, { type: "compaction/end", seq: 33, data: { compactionId: audit } });
  await wait();
  const step3 = await app.onPreStep({ agent, turn: 1, step: 3, messages: [] }, { kind: "enter", messages: [] });
  const state = app.store.get(agent.id);
  const request = serialized(step3);
  const requestPath = CAPTURE + "/" + audit + ".request.json";
  fs.writeFileSync(requestPath, request);
  return {
    retention: state.lastCompactionEpoch?.retention?.map((item) => ({ factId: item.factId, retention: item.retention, needsReinjection: item.needsReinjection })),
    epoch: state.epoch,
    recoveryNeeds: [...state.needs.values()].filter((need) => need.recoveryReason === "compaction_retention").map((need) => ({ id: need.id, fact: need.recoveryFactId })),
    step3Injection: hasReflex(step3),
    requestHasFact: request.includes("FREF2-002") && request.includes("<memory-reflex"),
    requestSha256: sha(request), requestPath,
    runtimeStatus: app.runtimeStatus(agent.id)
  };
}

await taskStart();
await planChange();
await noMemoryControl();
results.scenarios.compactionLost = await compaction({ retained: false, audit: "compaction-lost" });
results.scenarios.compactionRetained = await compaction({ retained: true, audit: "compaction-retained" });

const checks = [];
function check(name, ok, detail = null) {
  checks.push({ name, ok: Boolean(ok), detail });
}
const start = results.scenarios.taskStart;
check("task-start.has-task-model", start.taskModel?.primaryGoal?.includes("HI2821"));
check("task-start.predictive-needs", start.predictiveNeeds.length >= 3, start.predictiveNeeds.length);
check("task-start.step2-injects", start.step2Injection === true);
check("task-start.request-has-fact", start.requestHasFact === true);
check("task-start.real-request-header", start.statusAfterHeader === "injected_into_request", start.statusAfterHeader);
const plan = results.scenarios.planChange;
check("plan-change.plan-parsed", Array.isArray(plan.plan) && plan.plan.length >= 3, plan.plan?.length);
check("plan-change.predictive-needs", plan.predictiveNeeds.length >= 3, plan.predictiveNeeds.length);
check("plan-change.step2-injects", plan.step2Injection === true);
const control = results.scenarios.noMemoryControl;
check("no-memory.step1-does-not-inject", control.step1Injection === false);
check("no-memory.step2-does-not-inject", control.step2Injection === false);
const lost = results.scenarios.compactionLost;
check("compaction-lost.retention", lost.retention?.[0]?.retention === "lost");
check("compaction-lost.recovery-need", lost.recoveryNeeds.length === 1, lost.recoveryNeeds.length);
check("compaction-lost.step3-injects", lost.step3Injection === true);
check("compaction-lost.request-has-fact", lost.requestHasFact === true);
const retained = results.scenarios.compactionRetained;
check("compaction-retained.retention", retained.retention?.[0]?.retention === "retained_full");
check("compaction-retained.no-recovery-need", retained.recoveryNeeds.length === 0, retained.recoveryNeeds.length);
check("compaction-retained.step3-does-not-inject", retained.step3Injection === false);
check("compaction-retained.request-has-no-fact", retained.requestHasFact === false);
results.checks = checks;
results.passed = checks.every((item) => item.ok);
results.failed = checks.filter((item) => !item.ok);
fs.writeFileSync(OUT + "/REFLEX2_ZERO_CALL_RESULT.json", JSON.stringify(results, null, 2));
console.log(JSON.stringify({
  scenarios: Object.fromEntries(Object.entries(results.scenarios).map(([name, value]) => [name, {
    injection: value.step1Injection ?? null,
    step2Injection: value.step2Injection ?? null,
    step3Injection: value.step3Injection ?? null,
    requestHasFact: value.requestHasFact ?? null,
    retention: value.retention ?? null,
    pool: Array.isArray(value.pool) ? value.pool.length : value.pool?.entries ?? null,
    predictive: value.predictiveNeeds?.length ?? null,
    abstain: value.abstain ?? null
  }])),
  result: OUT + "/REFLEX2_ZERO_CALL_RESULT.json",
  passed: results.passed,
  checks: checks.length,
  failed: results.failed
}, null, 2));
if (!results.passed) process.exitCode = 1;