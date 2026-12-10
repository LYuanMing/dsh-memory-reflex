import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { MemoryReflexApp } from "../core/runtime/app.mjs";
import { normalizeConfig } from "../core/config/schema.mjs";
import { RollingCandidatePool } from "../core/session/candidate-pool.mjs";
import { SessionTaskModel } from "../core/session/task-model.mjs";
import { evaluateRetention } from "../core/session/context-epoch.mjs";
import { SessionArchiveAdapter } from "../core/session/session-archive.mjs";

const ROOT = "D:/OpenVikingData/dsh-memory-reflex";
const OUT = ROOT + "/docs/joint/j2/reflex2";
const WORK = "D:/OpenVikingData/_work/reflex2-p6-zero-call";
fs.mkdirSync(WORK, { recursive: true });
const sha = (value) => createHash("sha256").update(value).digest("hex");
const wait = (ms = 220) => new Promise((resolve) => setTimeout(resolve, ms));
const user = (text) => ({ id: "u-" + sha(text).slice(0, 10), role: "user", source: { kind: "user" }, content: [{ type: "text", text }] });
let appendSeq = 100;

// A pre-step decision only becomes a ledger record when the host actually
// appends the injected surface message. Emit that append explicitly here: the
// zero-call harness is a fake host, so omitting it leaves transactions in
// append_pending and makes the dedup evidence vacuous.
async function commitInjection(app, agent, state, decision, label) {
  const block = (decision.messages ?? []).find((message) => message?.source?.kind === "plugin:dsh-memory-reflex");
  if (!block?.id) return null;
  const before = state.injections.size;
  app.onSessionEvent({ id: agent.id }, { type: "user/message", seq: ++appendSeq, surfaceOp: "append", data: { id: block.id } });
  for (let i = 0; i < 50 && state.injections.size === before; i++) await wait(5);
  const record = [...state.injections.values()].at(-1);
  if (state.injections.size !== before + 1 || record?.messageId !== block.id) {
    throw new Error("append did not persist injection " + label + ": before=" + before + " after=" + state.injections.size + " id=" + block.id);
  }
  return { messageId: record.messageId, factIds: (record.facts ?? []).map((fact) => fact.id), contextEpoch: record.contextEpoch ?? null, seq: record.seq ?? null };
}
const serialized = (decision) => JSON.stringify({ messages: decision.messages ?? [] }, null, 2);
const hasReflex = (decision) => JSON.stringify(decision.messages ?? []).includes("<memory-reflex");

const base = {
  revision: "r1", tags: ["已验证"], evidenceLevel: "verified", evidenceLevels: ["verified"], evidenceStatus: "verified",
  conditions: [], exceptions: [], relations: [], requires: [], docRevision: "d1", negation: false, hedge: false
};
const scope = "viking://user/admin/memories/topics/test-project/";
const RF = { ...base, id: "F-P6-RF", nativeId: "F-P6-RF", statement: "HI2821 的射频由协议核管理，应用核通过 EM 描述符发送；TX 固定网格为 40.8349 ms，应用不能直接选择精确发送时刻。", answersGap: ["definition", "parameter", "condition"], entities: ["HI2821", "TSCH", "EM"], sourceUri: scope + "rf.md", scopeUri: scope };
const TIME = { ...base, id: "F-P6-TIME", nativeId: "F-P6-TIME", statement: "HI2821 的 TSCH 时隙边界由定时器 tick 与射频调度共同决定；应用可配置 125 us 边界，但 TX 起点仍受固定网格限制。", answersGap: ["parameter", "condition", "definition"], entities: ["HI2821", "TSCH", "125 us"], sourceUri: scope + "timing.md", scopeUri: scope };
const TAX = { ...base, id: "F-P6-TAX", nativeId: "F-P6-TAX", statement: "税务申报的截止日期是每月 15 日。", answersGap: ["parameter"], entities: ["税务", "截止日期"], sourceUri: scope + "tax.md", scopeUri: scope };
const COM15A = { ...base, id: "F-P6-COM15-A", nativeId: "F-P6-COM15-A", statement: "COM15 被 BurnTool.exe PID 4242 独占；直接结束进程后重试会在 setDataTerminalReady 处失败。", answersGap: ["failure_cause", "condition"], entities: ["COM15", "BurnTool.exe", "PID", "4242"], sourceUri: scope + "frozen-rf.md", scopeUri: scope };
const COM15B = { ...base, id: "F-P6-COM15-B", nativeId: "F-P6-COM15-B", statement: "安全恢复顺序：先确认并清理残留 BurnTool.exe，再启动 BurnTool 并轮询 COM15 独占，最后按复位键重试。", answersGap: ["condition", "definition"], entities: ["COM15", "BurnTool.exe"], sourceUri: scope + "frozen-rf.md", scopeUri: scope };

function makeApp({ docs, audit }) {
  const dir = WORK + "/" + audit;
  fs.mkdirSync(dir, { recursive: true });
  const state = { docs, queryFilter: null };
  const app = new MemoryReflexApp({ get: () => null }, normalizeConfig({
    mode: "active",
    runtimeInjection: { enabled: true, defaultEnabled: true },
    scope: { project: "test-project", scopeUri: scope },
    retrieval: { route: "find", factIndex: { enabled: false } },
    select: { grounding: false },
    reflex2: { enabled: true, initialRecall: { enabled: false } },
    audit: { dir },
    shadow: { logPath: dir + "/shadow.jsonl" }
  }), {
    router: { recall: async (request) => {
      const query = String(request?.query ?? "");
      const selected = state.queryFilter ? state.docs.filter((f) => state.queryFilter(query, f)) : state.docs;
      return { route: "B", items: selected.map((f) => ({ uri: f.sourceUri })), documents: [{ parsed: { facts: selected } }], errors: [], degraded: false };
    } }
  });
  return { app, state };
}

const results = { schema: "reflex2.p6-zero-call.v1", at: new Date().toISOString(), modelCalls: 0, embeddingCalls: 0, scenarios: {} };
function record(name, value) { results.scenarios[name] = value; }
function fileSha(rel) { return sha(fs.readFileSync(path.join(ROOT, rel))); }

async function startAndContinue({ docs, prompt, audit }) {
  const { app, state } = makeApp({ docs, audit });
  const agent = { id: "p6-" + audit, session: { id: "p6-" + audit } };
  await app.onAgentCreated(agent, "zero-call");
  const runtimeState = app.store.get(agent.id);
  const step1 = await app.onPreStep({ agent, turn: 1, step: 1, messages: [user(prompt)] }, { kind: "enter", messages: [user(prompt)] });
  await wait();
  const commit1 = await commitInjection(app, agent, runtimeState, step1, audit + ":step1");
  // A real second request still carries the user task and prior turn history.
  // Passing an empty message list made a task-complete negative control look
  // uncovered simply because the prompt had disappeared from the harness.
  const step2 = await app.onPreStep({ agent, turn: 1, step: 2, messages: [user(prompt)] }, { kind: "enter", messages: [user(prompt)] });
  await wait();
  const commit2 = await commitInjection(app, agent, runtimeState, step2, audit + ":step2");
  return { app, state: runtimeState, docsState: state, agent, step1, step2, commit1, commit2 };
}

// 1+2: task-start predictive recall and candidates with no tool failure
{
  const { app, state, agent, step1, step2 } = await startAndContinue({ docs: [RF], prompt: "调查 HI2821 的射频架构，判断它能否支持 TSCH 的精准定时收发。", audit: "start" });
  const status = app.runtimeStatus(agent.id);
  record("taskStart", {
    modelCalls: 0,
    step1Injection: hasReflex(step1),
    step2Injection: hasReflex(step2),
    injectionLedgerCount: state.injections.size,
    injectionFactIds: [...state.injections.values()].flatMap((row) => (row.facts ?? []).map((fact) => fact.id)),
    appendPendingCount: app.transactions.pending().length,
    predictiveNeeds: [...state.needs.values()].filter((need) => need.source?.kind === "predictive").map((need) => ({ id: need.id, question: need.question })),
    pool: state.rollingPool.snapshot({ includeFacts: true }).map((row) => ({ candidateId: row.candidateId, nativeId: row.fact?.nativeId, statement: row.fact?.statement, status: row.status })),
    requestSha256: sha(serialized(step2)),
    requestHasFact: serialized(step2).includes("F-P6-RF"),
    latest: status.latest ?? null
  });
}

// 3: RF architecture task expands into timing/scheduling; candidate pool updates
{
  const docs = [RF];
  const { app, state, agent, step2 } = await startAndContinue({ docs, prompt: "调查 HI2821 的射频架构，判断它能否支持 TSCH。", audit: "expand" });
  const before = { semanticVersion: state.taskModel.semanticVersion, subGoals: state.taskModel.subGoals.length, pool: state.rollingPool.snapshot().map((row) => row.candidateId) };
  docs.push(TIME);
  const sub = "另外，分析 HI2821 的 TSCH 时隙边界和定时调度。";
  await app.onPreStep({ agent, turn: 1, step: 3, messages: [user(sub)] }, { kind: "enter", messages: [user(sub)] });
  await wait(320);
  await app.onPreStep({ agent, turn: 1, step: 4, messages: [] }, { kind: "enter", messages: [] });
  await wait(320);
  const snap = state.rollingPool.snapshot({ includeFacts: true });
  record("subtaskExpansion", {
    before,
    after: { semanticVersion: state.taskModel.semanticVersion, subGoals: state.taskModel.subGoals.map((g) => ({ id: g.id, text: g.text, status: g.status })), taskGeneration: state.taskModel.taskGeneration },
    pool: snap.map((row) => ({ candidateId: row.candidateId, nativeId: row.fact?.nativeId, statement: row.fact?.statement, status: row.status, relatedNeedIds: row.relatedNeedIds, relatedSubGoalIds: row.relatedSubGoalIds })),
    timingPresent: snap.some((row) => row.fact?.id === "F-P6-TIME"),
    taskStillSameGeneration: state.taskModel.taskGeneration === 0
  });
}

// 4: a temporarily irrelevant candidate can reopen when the relevant subtask opens
{
  const pool = new RollingCandidatePool({ sessionId: "p6-reopen", taskGeneration: 0 });
  const model = new SessionTaskModel({ sessionId: "p6-reopen" });
  model.applyUserMessage("整理税务申报材料。");
  pool.add(TIME, { origin: "predictive", needId: "need-p6-time", relevance: 0.9, step: 1 });
  pool.reject(TIME, "condition_not_met", { hard: false });
  const taxEval = pool.evaluate({ taskModel: model, needs: [{ id: "need-p6-time", status: "closed", entities: [] }], step: 2 });
  const stillRejected = pool.get(TIME)?.status === "rejected";
  model.applyUserMessage("另外，分析 HI2821 的 TSCH 时隙边界和定时调度。");
  const timingEval = pool.evaluate({ taskModel: model, needs: [{ id: "need-p6-time", status: "open", entities: ["TSCH", "HI2821"], question: "TSCH 时隙边界" }], step: 3 });
  record("softReopen", {
    rejectedBefore: stillRejected,
    taxEvaluation: taxEval.map((row) => ({ candidateId: row.candidateId, status: row.status, relevance: row.relevance })),
    timingEvaluation: timingEval.map((row) => ({ candidateId: row.candidateId, status: row.status, relevance: row.relevance, taskProtected: row.taskProtected })),
    reopened: pool.get(TIME)?.status,
    changes: pool.stats().changes
  });
}

// 5: read-only historical session association keeps a real source
{
  const adapter = new SessionArchiveAdapter({
    root: "D:/OpenVikingData/viking/default/user/admin/sessions",
    user: "admin",
    scopeUri: scope,
    topicRoot: "D:/OpenVikingData/viking/default/user/admin/memories/topics",
    maxSessions: 112,
    topSessions: 6,
    maxArchivesPerSession: 2,
    maxCandidates: 16,
    minScore: 0.12
  });
  const association = await adapter.search({ taskText: "HI2821 射频驱动 定时器机制 TSCH 精准定时收发", project: "test-project", taskGeneration: 0 });
  const sessions = Array.isArray(association.sessions) ? association.sessions : [];
  record("historicalAssociation", {
    scannedSessions: association.scannedSessions,
    selectedSessions: association.selectedSessions,
    facts: association.facts.length,
    firstFacts: association.facts.slice(0, 5).map((fact) => ({ nativeId: fact.nativeId, statement: fact.statement, historicalSources: fact.historicalSources })),
    allSourcesVerified: association.facts.every((fact) => (fact.historicalSources ?? []).every((source) => source.sessionId && fs.existsSync("D:/OpenVikingData/viking/default/user/admin/sessions/" + source.sessionId))),
    selectedIdsExist: sessions.every((row) => fs.existsSync("D:/OpenVikingData/viking/default/user/admin/sessions/" + row.sessionId)),
    limitations: association.limitations
  });
}

// 7: no duplicate incremental injection inside one epoch
{
  const { app, state, agent, step2, commit2 } = await startAndContinue({ docs: [COM15A, COM15B], prompt: "COM15 烧录为什么失败？请依据 failure.log 给出安全恢复步骤。", audit: "dedup" });
  const before = state.injections.size;
  const step3 = await app.onPreStep({ agent, turn: 1, step: 3, messages: [] }, { kind: "enter", messages: [] });
  await wait();
  const commit3 = await commitInjection(app, agent, state, step3, "dedup:step3");
  const after3 = state.injections.size;
  const step4 = await app.onPreStep({ agent, turn: 1, step: 4, messages: [] }, { kind: "enter", messages: [] });
  await wait();
  const commit4 = await commitInjection(app, agent, state, step4, "dedup:step4");
  const factIds = [...state.injections.values()].flatMap((row) => (row.facts ?? []).map((fact) => fact.id));
  record("sameEpochDedup", {
    epoch: state.epoch,
    injectionsBefore: before,
    injectionsAfterStep3: after3,
    injectionsAfterStep4: state.injections.size,
    step2Injection: hasReflex(step2),
    step2Record: commit2,
    step3Injection: hasReflex(step3),
    step3Record: commit3,
    step4Injection: hasReflex(step4),
    step4Record: commit4,
    appendPendingCount: app.transactions.pending().length,
    factIds,
    uniqueFactIds: [...new Set(factIds)],
    allFactsUnique: factIds.length === new Set(factIds).size
  });
}

// 8: after compaction, only still-relevant knowledge is marked for recovery
{
  const retention = evaluateRetention({
    records: [
      { seq: 51, facts: [TIME], needIds: ["need-timing"] },
      { seq: 52, facts: [TAX], needIds: ["need-tax"] }
    ],
    summaryText: "压缩摘要：本段没有保留任何定时或税务细节。",
    shadowedSeqs: [51, 52],
    taskModel: { primaryGoal: "分析 HI2821 的 TSCH 时隙边界与定时调度", entities: ["HI2821", "TSCH"], subGoals: [], openQuestions: [], currentStep: "" }
  });
  record("compactionOnlyNeeded", {
    rows: retention.map((row) => ({ factId: row.factId, retention: row.retention, taskRelevant: row.taskRelevant, needsReinjection: row.needsReinjection })),
    relevantRecovered: retention.find((row) => row.factId === "F-P6-TIME")?.needsReinjection === true,
    irrelevantNotRecovered: retention.find((row) => row.factId === "F-P6-TAX")?.needsReinjection === false,
    compactionJsonSha256: fileSha("docs/joint/j2/reflex2/REFLEX2_COMPACTION_REGRESSION.json")
  });
}

// 9: task switch clears unrelated candidates
{
  const { app, state, docsState, agent, step2 } = await startAndContinue({ docs: [RF, TIME, TAX], prompt: "调查 HI2821 的射频架构和 TSCH 支持性。", audit: "switch" });
  docsState.queryFilter = (query, fact) => /税务|tax/i.test(query) ? fact.id === "F-P6-TAX" : fact.id !== "F-P6-TAX";
  const beforeRows = state.rollingPool.snapshot({ includeFacts: true });
  const before = beforeRows.map((row) => row.fact?.id);
  const beforeCandidateIds = beforeRows.map((row) => row.candidateId);
  const switchText = "另外还有一个完全无关的税务申报问题，帮我整理材料。";
  await app.onPreStep({ agent, turn: 1, step: 3, messages: [user(switchText)] }, { kind: "enter", messages: [user(switchText)] });
  const resetSize = state.rollingPool.snapshot().length;
  await wait(420);
  const after = state.rollingPool.snapshot({ includeFacts: true });
  record("taskSwitch", {
    before,
    beforeCandidateIds,
    resetSize,
    after: after.map((row) => ({ candidateId: row.candidateId, nativeId: row.fact?.nativeId, statement: row.fact?.statement, status: row.status })),
    oldCandidatesGone: after.every((row) => !beforeCandidateIds.includes(row.candidateId)),
    taskGeneration: state.taskModel.taskGeneration,
    goal: state.taskModel.primaryGoal,
    noRfInherited: after.every((row) => !/HI2821|TSCH|射频/.test(row.fact?.statement ?? "")),
    step2HadRf: hasReflex(step2)
  });
}

// 10: actual two-process restart evidence
{
  const p = JSON.parse(fs.readFileSync(path.join(ROOT, "docs/joint/j2/reflex2/REFLEX2_PERSISTENCE_RESULT.json"), "utf8"));
  const checks = p.checks ?? {};
  record("restart", {
    status: p.status,
    schemaVersion: p.snapshot?.schemaVersion ?? p.observation?.schemaVersion ?? null,
    stateRestored: p.observation?.stateRestored ?? null,
    newInjection: p.observation?.newInjection ?? null,
    checks: checks,
    allChecksPass: Object.values(checks).every(Boolean),
    fileSha256: fileSha("docs/joint/j2/reflex2/REFLEX2_PERSISTENCE_RESULT.json")
  });
}

// 6: actual DSH headless request bytes contain the delivered block
{
  const t = JSON.parse(fs.readFileSync(path.join(ROOT, "docs/joint/j2/reflex2/REFLEX2_RUNTIME_DELIVERY_TRACE.json"), "utf8"));
  record("actualDshRequest", {
    status: t.status,
    sessionId: t.runtime?.sessionId,
    preInjectionMemoryBlocks: t.preInjectionRequest?.memoryBlockCount,
    deliveryMemoryBlocks: t.deliveryRequest?.memoryBlockCount,
    deliveryNeedIds: t.deliveryRequest?.needIds,
    deliveryFacts: t.deliveryRequest?.factLabels,
    requestSha256: t.deliveryRequest?.requestSha256,
    checks: t.checks,
    allChecksPass: Object.values(t.checks ?? {}).every(Boolean),
    fileSha256: fileSha("docs/joint/j2/reflex2/REFLEX2_RUNTIME_DELIVERY_TRACE.json")
  });
}

// Negative control: relevant-looking knowledge is present, but the task specification already contains it.
{
  const prompt = "COM15 被 BurnTool.exe PID 4242 独占；直接结束进程会在 setDataTerminalReady 处失败。安全恢复顺序：先确认并清理残留 BurnTool.exe，再启动 BurnTool 并轮询 COM15 独占，最后按复位键重试。以上这些都是我已经知道的完整规范，不要再补充任何记忆。只确认是否还需要读取 failure.log。";
  const { app, state, agent, step1, step2 } = await startAndContinue({ docs: [COM15A, COM15B], prompt, audit: "negative" });
  const blockOf = (decision) => {
    const text = JSON.stringify(decision.messages ?? []);
    return text.match(/<memory-reflex[\s\S]*?<\/memory-reflex>/)?.[0] ?? null;
  };
  record("negativeControl", {
    step1Injection: hasReflex(step1),
    step2Injection: hasReflex(step2),
    step1Block: blockOf(step1),
    step2Block: blockOf(step2),
    pool: state.rollingPool.snapshot({ includeFacts: true }).map((row) => ({ nativeId: row.fact?.nativeId, status: row.status, relevance: row.relevance })),
    injectedFacts: [...state.injections.values()].flatMap((row) => (row.facts ?? []).map((fact) => fact.nativeId)),
    latestOutcome: app.runtimeStatus(agent.id).latest?.outcome ?? null,
    latestAbstainReason: app.runtimeStatus(agent.id).latest?.abstainReason ?? null
  });
}

const checks = [];
function check(name, ok, detail = null) { checks.push({ name, ok: Boolean(ok), detail }); }
check("1.task-start-predictive-needs", results.scenarios.taskStart.predictiveNeeds.length >= 1, results.scenarios.taskStart.predictiveNeeds.length);
check("2.no-tool-failure-still-has-candidates-and-injection", results.scenarios.taskStart.pool.length >= 1 && results.scenarios.taskStart.step2Injection === true, { pool: results.scenarios.taskStart.pool.length, injection: results.scenarios.taskStart.step2Injection });
check("3.subtask-updates-candidate-pool", results.scenarios.subtaskExpansion.timingPresent === true && results.scenarios.subtaskExpansion.after.semanticVersion > results.scenarios.subtaskExpansion.before.semanticVersion, results.scenarios.subtaskExpansion.after);
check("4.soft-rejected-candidate-reopens", results.scenarios.softReopen.rejectedBefore === true && ["retrieved", "qualified"].includes(results.scenarios.softReopen.reopened), results.scenarios.softReopen.reopened);
check("5.historical-association-keeps-real-source", results.scenarios.historicalAssociation.facts > 0 && results.scenarios.historicalAssociation.allSourcesVerified === true && results.scenarios.historicalAssociation.selectedIdsExist === true, results.scenarios.historicalAssociation.selectedSessions);
check("6.actual-dsh-request-contains-block", results.scenarios.actualDshRequest.allChecksPass === true && results.scenarios.actualDshRequest.deliveryMemoryBlocks === 1, results.scenarios.actualDshRequest.requestSha256);
check("7.no-duplicate-in-same-epoch", results.scenarios.sameEpochDedup.injectionsAfterStep3 > 0 && results.scenarios.sameEpochDedup.injectionsAfterStep4 === results.scenarios.sameEpochDedup.injectionsAfterStep3 && results.scenarios.sameEpochDedup.step4Injection === false && results.scenarios.sameEpochDedup.factIds.length > 0 && results.scenarios.sameEpochDedup.allFactsUnique === true && results.scenarios.sameEpochDedup.appendPendingCount === 0, results.scenarios.sameEpochDedup);
check("8.compaction-recovers-only-needed", results.scenarios.compactionOnlyNeeded.relevantRecovered === true && results.scenarios.compactionOnlyNeeded.irrelevantNotRecovered === true, results.scenarios.compactionOnlyNeeded.rows);
check("9.task-switch-clears-unrelated", results.scenarios.taskSwitch.noRfInherited === true && results.scenarios.taskSwitch.oldCandidatesGone === true && results.scenarios.taskSwitch.taskGeneration >= 1, results.scenarios.taskSwitch);
check("10.restart-restores-safely-without-new-injection", results.scenarios.restart.allChecksPass === true && results.scenarios.restart.newInjection !== true, results.scenarios.restart.checks);
check("negative.task-spec-complete-no-unnecessary-injection", results.scenarios.negativeControl.step1Injection === false && results.scenarios.negativeControl.step2Injection === false, results.scenarios.negativeControl);

results.checks = checks;
results.passed = checks.every((item) => item.ok);
results.failed = checks.filter((item) => !item.ok);
results.evidenceBatch = {
  batchId: "p6-zero-call-" + results.at,
  basis: "local zero-call harness; no completion or embedding provider calls",
  note: "Runtime delivery-trace files may be regenerated by later batches; fileSha256 values cited here identify the exact bytes used in this batch and are not claims that the final delivery files share that hash."
};
results.historicalBatches = [{
  commit: "33aaa30",
  file: "REFLEX2_ZERO_CALL_SUITE.historical-33aaa30.json",
  sha256: fileSha("docs/joint/j2/reflex2/REFLEX2_ZERO_CALL_SUITE.historical-33aaa30.json"),
  note: "Preserved pre-fix batch with vacuous sameEpochDedup ledger; not overwritten by later runs."
}];
const outPath = OUT + "/REFLEX2_ZERO_CALL_SUITE.json";
fs.writeFileSync(outPath, JSON.stringify(results, null, 2));
console.log(JSON.stringify({ outPath, passed: results.passed, checks: checks.length, failed: results.failed, scenarioKeys: Object.keys(results.scenarios) }, null, 2));
if (!results.passed) process.exitCode = 1;
