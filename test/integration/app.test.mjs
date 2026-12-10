import test from "node:test";
import assert from "node:assert/strict";
import { MemoryReflexApp } from "../../core/runtime/app.mjs";
import { validityGate } from "../../core/select/validity.mjs";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeConfig, makeFact, makeNeed } from "../helpers.mjs";
import { contextUnitsFromLog } from "../../core/context/awareness.mjs";

const agent = { id: "session-test" };
const msg = (text) => ({ id: "m-" + Math.random(), role: "user", source: { kind: "user" }, content: [{ type: "text", text }] });
const fact = makeFact({ statement: "固件 v1.4 需要串口 COM15。", answersGap: ["version", "parameter"], entities: ["COM15"] });

function fakeRouter(docs = [{ parsed: { facts: [fact] } }]) {
  return { recall: async () => ({ route: "B", items: [{ uri: fact.sourceUri }], documents: docs, errors: [], degraded: false }) };
}

function makeApp(overrides = {}, deps = {}) {
  return new MemoryReflexApp({ get: () => null }, makeConfig(overrides), { router: fakeRouter(), ...deps });
}

test("active mode injects only via pre-step and commits only after persisted event", async () => {
  const app = makeApp();
  await app.onAgentCreated(agent, "startup");
  const user = msg("必须用 COM15 烧录，固件版本是多少？");
  const d = await app.onPreStep({ agent, turn: 1, step: 1, messages: [user] }, { kind: "enter", messages: [user] });
  assert.equal(d.messages.length, 2);
  const injection = d.messages[1];
  assert.equal(injection.source.kind, "plugin:dsh-memory-reflex");
  assert.equal(injection.source.form, "notice");
  assert.match(injection.source.summary, /本次回忆/);
  assert.equal(app.ledger.records.length, 0);
  assert.ok(app.budget.pendingTokens("session-test") > 0);
  app.onSessionEvent({ id: "session-test" }, { type: "user/message", seq: 9, surfaceOp: "append", data: { id: injection.id, role: "user", source: injection.source } });
  assert.equal(app.ledger.records.length, 1);
  assert.equal(app.budget.pendingTokens("session-test"), 0);
  app.onSessionEvent({ id: "session-test" }, { type: "user/message", seq: 9, surfaceOp: "append", data: { id: injection.id, role: "user", source: injection.source } });
  assert.equal(app.ledger.records.length, 1);
  const d2 = await app.onPreStep({ agent, turn: 1, step: 2, messages: [] }, { kind: "enter", messages: [user] });
  assert.equal(d2.messages.length, 1, "a satisfied need must not inject the same fact twice");
});

test("runtime injection OFF suppresses retrieval and the injection message, then ON uses the next pre-step", async () => {
  let calls = 0;
  const app = new MemoryReflexApp({ get: () => null }, makeConfig(), {
    router: { recall: async () => { calls += 1; return { route: "B", items: [{ uri: fact.sourceUri }], documents: [{ parsed: { facts: [fact] } }], errors: [], degraded: false }; } }
  });
  await app.onAgentCreated(agent, "startup");
  app.setRuntimeInjection("session-test", false, "test");
  const user = msg("必须用 COM15 烧录，固件版本是多少？");
  const off = await app.onPreStep({ agent, turn: 1, step: 1, messages: [user] }, { kind: "enter", messages: [user] });
  assert.equal(off.messages.length, 1, "OFF must not add an injection message");
  assert.equal(calls, 0, "OFF must not perform a backend recall");
  const offStatus = app.runtimeStatus("session-test");
  assert.equal(offStatus.enabled, false);
  assert.equal(offStatus.latest.abstainReason, "runtime_off");
  assert.equal(offStatus.stage, 0);

  app.setRuntimeInjection("session-test", true, "test");
  const on = await app.onPreStep({ agent, turn: 1, step: 2, messages: [] }, { kind: "enter", messages: [user] });
  assert.equal(on.messages.length, 2, "ON must inject on the next pre-step");
  assert.equal(calls, 1, "ON restores the normal recall path");
  const onStatus = app.runtimeStatus("session-test");
  assert.equal(onStatus.enabled, true);
  assert.equal(onStatus.stage, 4);
  assert.ok(onStatus.latest.injectedFactIds.includes(fact.id));
});

test("session knowledge suppresses the same assertion across turns", async () => {
  const app = makeApp({
    context: { awareness: { enabled: true } },
    sessionDedup: { enabled: true }
  });
  await app.onAgentCreated(agent, "startup");
  const user = msg("必须用 COM15 烧录，固件版本是多少？");
  const d1 = await app.onPreStep({ agent, turn: 1, step: 1, messages: [user] }, { kind: "enter", messages: [user] });
  assert.equal(d1.messages.length, 2, "the first turn injects the fact");
  const injection = d1.messages[1];
  app.onSessionEvent({ id: "session-test" }, {
    type: "user/message", seq: 9, surfaceOp: "append",
    data: { id: injection.id, role: "user", source: injection.source }
  });
  const state = app.store.get("session-test");
  assert.equal(state.sessionKnowledge.isKnown(fact), true, "the canonical assertion is now known");
  const d2 = await app.onPreStep({ agent, turn: 2, step: 2, messages: [user] }, { kind: "enter", messages: [user] });
  assert.equal(d2.messages.length, 1, "the same assertion is not injected twice");
  assert.equal(state.sessionKnowledge.isKnown(fact), true);
});

test("a fact already asserted in the visible context is not injected again", async () => {
  const app = makeApp({ context: { awareness: { enabled: true } }, select: { groupGeneration: { enabled: true } } });
  await app.onAgentCreated(agent, "startup");
  const user = msg("固件 v1.4 需要什么串口？");
  const seen = { id: "m-seen", role: "user", source: { kind: "user" }, content: [{ type: "text", text: "固件 v1.4 需要串口 COM15。" }] };
  agent.session = { log: [{ type: "user/message", seq: 1, data: seen }] };
  const d = await app.onPreStep({ agent, turn: 1, step: 1, messages: [user] }, { kind: "enter", messages: [user] });
  assert.equal(d.messages.length, 1, "no injection when the fact is already visible");
  const decisions = app.loggers.decisions.records ?? [];
  const pre = decisions.find((r) => r.kind === "pre_step_decision");
  if (pre) assert.ok(["abstain", "already_injected", "fully_known_context"].some((x) => JSON.stringify(pre).includes(x)));
  delete agent.session;
});

test("a stale Topic candidate gets KSC lifecycle before the validity gate", async () => {
  const scopeUri = "viking://user/topic-verify/memories/topics/ovtest/";
  const oldTopic = makeFact({
    id: "F-topic-old", nativeId: "F001", statement: "Ollama 服务端 timeout=900 秒。",
    entities: ["Ollama", "服务端"], answersGap: ["parameter"],
    sourceUri: scopeUri + "alpha.md", scopeUri
  });
  const successor = makeFact({
    id: "asrt-new", nativeId: "F001", statement: "Ollama 服务端 timeout=300 秒。",
    entities: ["Ollama", "服务端"], answersGap: ["parameter"],
    sourceUri: scopeUri + "beta.md", scopeUri, revision: "asrt-new@1",
    lifecycleStatus: "unknown", eligibilityStatus: "conditional"
  });
  const fakeApi = {
    apiVersion: "v2",
    lastHealth: { generation: "gen-test", relationRevision: 1, corpusCompleteness: "complete" },
    resolve: async () => ({ facts: [{ ...oldTopic, lifecycleStatus: "superseded", ksc: {
      knowledgeKey: "kk:test:timeout", assertionId: "asrt-old", assertionRevision: "1",
      lifecycle: { status: "superseded", basis: "explicit_authoritative" }, supersession: { supersededBy: ["asrt-new"], supersedes: [] }
    } }] }),
    assertionCurrent: async () => ({ items: [{ assertion_id: "asrt-new" }] }),
    toFactsV2: () => ({ facts: [successor] })
  };
  const app = makeApp({}, { factApi: fakeApi });
  await app.onAgentCreated(agent, "startup");
  const state = app.store.get("session-test");
  const need = makeNeed({
    id: "need-p036", kind: "knowledge", question: "Ollama 服务端的 timeout 是多少秒？",
    gap: { type: "parameter", description: "timeout 取值", resolved: false },
    entities: ["Ollama", "服务端"], scopeUri, blocking: false
  });
  const out = await app.resolveTopicSuccessors({ state, need, facts: [oldTopic], scopeUri });
  assert.equal(out.length, 1);
  assert.match(out[0].statement, /300/);
  assert.equal(oldTopic.lifecycleStatus, "superseded");
  assert.deepEqual(oldTopic.ksc.supersession.supersededBy, ["asrt-new"]);
  const gate = validityGate({
    facts: [oldTopic], need, config: app.config,
    runtimeFacts: { successorsByKey: new Map([["kk:test:timeout", successor]]) }
  });
  assert.equal(gate.ok, false);
  assert.equal(gate.rejected[0].reason, "superseded");
  // A committed replacement whose successor cannot be read is a known-replaced
  // value. It must not be presented as current, and it must not masquerade as
  // merely "unverified current" either.
  const unresolved = validityGate({ facts: [oldTopic], need, config: app.config, runtimeFacts: {} });
  assert.equal(unresolved.ok, false);
  assert.equal(unresolved.rejected[0].reason, "successor_unresolved");
});

test("tool failure focuses on the device rather than the error class", async () => {
  const app = makeApp();
  await app.onAgentCreated(agent, "startup");
  const user = msg("执行一个打开串口的命令，失败时说明原因。");
  await app.onPreStep({ agent, turn: 1, step: 1, messages: [user] }, { kind: "enter", messages: [user] });
  await app.onToolResult(
    { agent, name: "pwsh", callId: "c1", arguments: "{}" },
    { isError: true, content: [{ type: "text", text: "[stderr]\nWrite-Error: cannot open COM15: access denied\r\n[exit code: 1]" }] }
  );
  const need = [...app.store.get("session-test").needs.values()].find((n) => n.ruleId === "R3");
  assert.ok(need, "tool failure must admit a recovery need");
  assert.equal(need.structure.focus, "COM15");
  assert.equal(need.structure.requiredAttribute, "failure_cause");
});

test("async recall merges an independent fact-index result", async () => {
  const indexed = makeFact({
    id: "F31e3cf0ad0",
    statement: "在什么条件下事实集合值得注入？只有预计净收益大于零的事实集合才值得注入。",
    answersGap: ["condition"],
    entities: ["事实集合", "净收益"],
    revision: "r-index"
  });
  const factIndex = {
    size: 1,
    embedder: null,
    upsert: () => ({ changedIds: [] }),
    search: async () => ({ facts: [indexed], counts: { bm25: 1 }, denseUnavailable: null, durationMs: 1 })
  };
  const app = makeApp({}, { factIndex });
  await app.onAgentCreated(agent, "startup");
  const user = msg("在什么条件下事实集合值得注入？");
  const first = await app.onPreStep({ agent, turn: 1, step: 1, messages: [user] }, { kind: "enter", messages: [user] });
  assert.equal(first.messages.length, 1, "async candidates are not available in the same step");
  await app.recall.drain();
  const second = await app.onPreStep({ agent, turn: 1, step: 2, messages: [] }, { kind: "enter", messages: [user] });
  assert.equal(second.messages.length, 2, "the next pre-step injects the fact-index candidate");
  assert.match(second.messages[1].content[0].text, /F139|事实集合/);
});

test("missing persisted event releases budget on expiry", async () => {
  const app = makeApp();
  await app.onAgentCreated(agent, "startup");
  const user = msg("必须用 COM15 烧录，固件版本是多少？");
  const d = await app.onPreStep({ agent, turn: 1, step: 1, messages: [user] }, { kind: "enter", messages: [user] });
  assert.equal(d.messages.length, 2);
  const state = app.store.get("session-test");
  for (const txn of app.transactions.expire(5)) app.controller.onExpired(txn, state);
  assert.equal(app.budget.pendingTokens("session-test"), 0);
  assert.equal(app.ledger.records.length, 0);
});

test("persisted snapshot restores facts, injections and ledger after restart", async () => {
  const dir = mkdtempSync(join(tmpdir(), "reflex-persist-"));
  const overrides = { persistence: { enabled: true, dir, ttlSec: 3600 } };
  const app1 = makeApp(overrides);
  await app1.onAgentCreated(agent, "startup");
  const user = msg("必须用 COM15 烧录，固件版本是多少？");
  const d1 = await app1.onPreStep({ agent, turn: 1, step: 1, messages: [user] }, { kind: "enter", messages: [user] });
  assert.equal(d1.messages.length, 2);
  const injection = d1.messages[1];
  app1.onSessionEvent({ id: "session-test" }, { type: "user/message", seq: 9, surfaceOp: "append", data: { id: injection.id } });
  const saved = app1.persistence.load("session-test");
  assert.ok(saved, "persisted event must write a snapshot before process exit");
  assert.equal(saved.injections.length, 1);
  assert.equal(saved.ledger.length, 1);
  const tokens = app1.ledger.totalTokens("session-test");

  const app2 = makeApp(overrides);
  await app2.onAgentCreated(agent, "startup");
  const restored = app2.store.get("session-test");
  assert.equal(restored.injections.size, 1);
  assert.equal(app2.ledger.records.length, 1);
  assert.equal(app2.ledger.totalTokens("session-test"), tokens);
  const d2 = await app2.onPreStep({ agent, turn: 1, step: 2, messages: [user] }, { kind: "enter", messages: [user] });
  assert.equal(d2.messages.length, 1, "restored ledger must prevent duplicate injection");
});

test("a duplicate persisted event does not charge the ledger or budget twice", async () => {
  const app = makeApp();
  await app.onAgentCreated(agent, "startup");
  const user = msg("必须用 COM15 烧录，固件版本是多少？");
  const d = await app.onPreStep({ agent, turn: 1, step: 1, messages: [user] }, { kind: "enter", messages: [user] });
  const injection = d.messages[1];
  const event = { type: "user/message", seq: 9, surfaceOp: "append", data: { id: injection.id } };
  app.onSessionEvent({ id: "session-test" }, event);
  const tokens = app.ledger.totalTokens("session-test");
  app.onSessionEvent({ id: "session-test" }, event);
  assert.equal(app.ledger.records.length, 1);
  assert.equal(app.ledger.totalTokens("session-test"), tokens);
  assert.equal(app.budget.pendingTokens("session-test"), 0);
});

test("a restored compaction range is visible-unknown, not silently known", async () => {
  const dir = mkdtempSync(join(tmpdir(), "reflex-compact-"));
  const overrides = {
    persistence: { enabled: true, dir, ttlSec: 3600 },
    context: { awareness: { enabled: true } },
    sessionDedup: { enabled: true }
  };
  const app1 = makeApp(overrides);
  await app1.onAgentCreated(agent, "startup");
  const user = msg("必须用 COM15 烧录，固件版本是多少？");
  const d = await app1.onPreStep({ agent, turn: 1, step: 1, messages: [user] }, { kind: "enter", messages: [user] });
  app1.onSessionEvent({ id: "session-test" }, { type: "user/message", seq: 9, surfaceOp: "append", data: { id: d.messages[1].id } });
  app1.onSessionEvent({ id: "session-test" }, { type: "assistant/message", surfaceOp: { op: "replace", startSeq: 5, endSeq: 12 }, data: {} });
  const saved = app1.persistence.load("session-test");
  assert.equal(saved.compactedRanges.length, 1);

  const app2 = makeApp(overrides);
  await app2.onAgentCreated(agent, "startup");
  const restored = app2.store.get("session-test");
  const assessed = restored.sessionKnowledge.assess(fact);
  assert.equal(assessed.known, false);
  assert.equal(assessed.coverage, "visibility_unknown");
});

test("shadow runs the algorithm but never injects or writes the real ledger", async () => {
  const captured = [];
  const app = makeApp({ mode: "shadow" }, { decisionLogger: { write: (kind, fields) => captured.push({ kind, fields }) } });
  await app.onAgentCreated(agent, "startup");
  const user = msg("必须用 COM15 烧录，固件版本是多少？");
  const d = await app.onPreStep({ agent, turn: 1, step: 1, messages: [user] }, { kind: "enter", messages: [user] });
  assert.equal(d.messages.length, 1);
  assert.equal(app.ledger.records.length, 0);
  assert.equal(app.store.get("session-test").needs.size, 0);
  assert.ok(app.store.get("session-test").shadowView.needs.size >= 1);
  // Shadow audit is the review corpus for the gate; it must carry the question
  // that the need was raised for, not just opaque ids.
  const explained = app.runtimeStatus("session-test").explain.latest;
  assert.ok(explained && explained.needs.length >= 1, "shadow Need must be explained");
  const explainedNeed = explained.needs[0];
  assert.equal(explainedNeed.shadow, true);
  assert.equal(explainedNeed.chain.selected, true);
  assert.equal(explainedNeed.chain.serialized, false);
  assert.equal(explainedNeed.chain.inRequest, false);
  assert.ok(explainedNeed.candidates.length >= 1);
  assert.ok(explainedNeed.selectedFactIds.length >= 1);
  const shadow = captured.find((entry) => entry.kind === "shadow_decision");
  assert.ok(shadow, "shadow decision must be audited");
  assert.equal(shadow.fields.sessionId, "session-test");
  assert.equal(shadow.fields.step, 1);
  assert.ok(shadow.fields.needs.length >= 1);
  assert.ok(shadow.fields.needs.every((need) => typeof need.question === "string" && need.question.length > 0));
  const preStep = captured.find((entry) => entry.kind === "pre_step_decision");
  assert.ok(preStep.fields.needs.every((need) => typeof need.question === "string" && need.question.length > 0));
  assert.ok(preStep.fields.candidates.every((entry) => Array.isArray(entry.candidateIds)));
  const shadowFile = app.config.shadow.logPath;
  const { readFileSync } = await import("node:fs");
  const rows = readFileSync(shadowFile, "utf8").trim().split("\n").map((line) => JSON.parse(line));
  assert.ok(rows.some((row) => row.kind === "shadow_decision"), "shadow.logPath must receive the decision");
  // The next step must carry the shadow-view Need into the new explain attempt;
  // otherwise candidates/selection are missing from the panel.
  await app.onPreStep({ agent, turn: 1, step: 2, messages: [user] }, { kind: "enter", messages: [user] });
  const carried = app.runtimeStatus("session-test").explain.latest;
  assert.ok(carried && carried.needs.length >= 1, "shadow-view Need must survive into the next explain attempt");
  assert.equal(carried.needs[0].id, explainedNeed.id);
});

test("bounded graph expansion adds a contradicting fact only for allowed need kinds", async () => {
  const app = makeApp();
  await app.onAgentCreated(agent, "startup");
  const state = app.store.get("session-test");
  const view = app.view(state, "active");
  const f2 = makeFact({ id: "fact-2", nativeId: "F002", statement: "串口 COM15 已释放，可以烧录。", entities: ["COM15"] });
  const f1 = makeFact({ id: "fact-1", statement: "烧录失败是因为串口未释放。contradicts F002", entities: ["COM15"] });
  app.indexFacts(view, [f1, f2]);
  const need = { ...makeNeed({ kind: "counterevidence", gap: { type: "counterexample", description: "反例" }, question: "COM15 烧录失败的反例" }), id: "need-c" };
  view.needs.set(need.id, need);
  view.candidates.set(need.id, { facts: [f1] });
  const added = app.expandGraphCandidates(view, state);
  assert.equal(added[need.id], 1);
  assert.ok(view.candidates.get(need.id).facts.some((f) => f.id === "fact-2"));
});

test("compaction replace bumps epoch and drops injected seqs", async () => {
  const app = makeApp();
  await app.onAgentCreated(agent, "startup");
  const user = msg("必须用 COM15 烧录，固件版本是多少？");
  const d = await app.onPreStep({ agent, turn: 1, step: 1, messages: [user] }, { kind: "enter", messages: [user] });
  const injection = d.messages[1];
  app.onSessionEvent({ id: "session-test" }, { type: "user/message", seq: 9, surfaceOp: "append", data: { id: injection.id } });
  app.onSessionEvent({ id: "session-test" }, { type: "assistant/message", surfaceOp: { op: "replace", startSeq: 5, endSeq: 12 }, data: {} });
  assert.equal(app.store.get("session-test").epoch, 1);
  assert.equal(app.store.get("session-test").injectedSeqs.size, 0);
});

test("real DSH compaction consumes shadowedSeqs and records retention", async () => {
  const app = makeApp({ context: { awareness: { enabled: true } }, sessionDedup: { enabled: true } });
  await app.onAgentCreated(agent, "startup");
  const user = msg("必须用 COM15 烧录，固件版本是多少？");
  const d = await app.onPreStep({ agent, turn: 1, step: 1, messages: [user] }, { kind: "enter", messages: [user] });
  const injection = d.messages[1];
  app.onSessionEvent({ id: "session-test" }, { type: "user/message", seq: 9, surfaceOp: "append", data: { id: injection.id } });
  assert.equal(app.ledger.records.length, 1);

  app.onSessionEvent({ id: "session-test" }, { type: "compaction/start", seq: 30, data: { compactionId: "c-real", turn: 1 } });
  app.onSessionEvent({ id: "session-test" }, {
    type: "compaction/summary", seq: 31,
    data: {
      compactionId: "c-real", summary: [{ type: "text", text: "无关摘要，不包含那条事实。" }],
      shadowedRange: { start: 20, end: 10 }, shadowedSeqs: [9], shadowedTokenCount: 50,
      provider: "mock", model: "mock"
    }
  });
  app.onSessionEvent({ id: "session-test" }, {
    type: "user/message", seq: 32, surfaceOp: { op: "replace", startSeq: 20, endSeq: 10 },
    sourceEventSeqs: [30, 31], data: { id: "checkpoint-real" }
  });
  app.onSessionEvent({ id: "session-test" }, { type: "compaction/end", seq: 33, data: { compactionId: "c-real" } });

  const state = app.store.get("session-test");
  assert.equal(state.epoch, 1, "the real checkpoint advances the epoch exactly once");
  assert.equal(state.injectedSeqs.size, 0, "the shadowed injection is removed");
  assert.equal([...state.injections.values()][0].compacted, true);
  assert.equal(state.compactionEpochs.length, 1);
  assert.equal(state.lastCompactionEpoch.compactionId, "c-real");
  assert.deepEqual(state.lastCompactionEpoch.shadowedSeqs, [9]);
  assert.equal(state.lastCompactionEpoch.retention[0].retention, "lost");
  assert.ok(state.lastCompactionEpoch.needsReinjection.includes(fact.id));
});

test("a runtime-context system replace is not treated as compaction", async () => {
  const app = makeApp();
  await app.onAgentCreated(agent, "startup");
  app.onSessionEvent({ id: "session-test" }, { type: "system/message", seq: 4, surfaceOp: { op: "replace", startSeq: 4, endSeq: 4 }, data: {} });
  assert.equal(app.store.get("session-test").epoch, 0);
});

test("context awareness uses shadowedSeqs instead of a reversed range", () => {
  const log = [
    { type: "user/message", seq: 6, data: { role: "user", content: [{ type: "text", text: "six visible" }] } },
    { type: "user/message", seq: 9, data: { role: "user", content: [{ type: "text", text: "nine hidden" }] } },
    { type: "user/message", seq: 15, data: { role: "user", content: [{ type: "text", text: "fifteen visible" }] } },
    { type: "compaction/summary", seq: 31, data: { summary: [{ type: "text", text: "summary" }], shadowedSeqs: [9] } },
    { type: "user/message", seq: 32, surfaceOp: { op: "replace", startSeq: 20, endSeq: 10 }, data: { role: "user", content: [{ type: "text", text: "checkpoint" }] } }
  ];
  const units = contextUnitsFromLog(log);
  const bySeq = new Map(units.map((unit) => [unit.seq, unit]));
  assert.equal(bySeq.get(6).visibility, "visible");
  assert.equal(bySeq.get(9).visibility, "unknown");
  assert.equal(bySeq.get(15).visibility, "visible", "a non-contiguous seq outside shadowedSeqs stays visible");
});

test("Reflex 2.0 builds a task model and predictive Needs at task start", async () => {
  const app = makeApp({ reflex2: { enabled: true } });
  await app.onAgentCreated(agent, "startup");
  const user = msg("调查 HI2821 的射频能力，分析它能否支持 TSCH 协议。");
  await app.onPreStep({ agent, turn: 1, step: 1, messages: [user] }, { kind: "enter", messages: [user] });
  const state = app.store.get("session-test");
  assert.match(state.taskModel.primaryGoal, /HI2821/);
  const predictive = [...state.needs.values()].filter((need) => need.source?.kind === "predictive");
  assert.ok(predictive.length >= 2, "feasibility and timing/protocol gaps become predictive Needs");
  assert.ok(predictive.every((need) => need.ruleId === "P1-predictive" && need.blocking === false));
  assert.ok(state.rollingPool);
});

test("Reflex 2.0 takes an assistant plan into the task model and predictive Needs", async () => {
  const app = makeApp({ reflex2: { enabled: true } });
  await app.onAgentCreated(agent, "startup");
  const user = msg("调查 HI2821 的射频能力，分析它能否支持 TSCH 协议。");
  await app.onPreStep({ agent, turn: 1, step: 1, messages: [user] }, { kind: "enter", messages: [user] });
  app.onSessionEvent({ id: "session-test" }, {
    type: "assistant/message", seq: 2,
    data: { message: { role: "assistant", content: [{ type: "text", text: "计划\n1. 阅读芯片手册\n2. 分析射频时序\n3. 测量 RX/TX 切换" }] } }
  });
  const before = app.store.get("session-test");
  const version = before.taskModel.version;
  assert.deepEqual(before.taskModel.executionPlan.map((item) => item.text), ["阅读芯片手册", "分析射频时序", "测量 RX/TX 切换"]);
  await app.onPreStep({ agent, turn: 1, step: 2, messages: [] }, { kind: "enter", messages: [] });
  const state = app.store.get("session-test");
  assert.equal(state.taskModel.version, version);
  assert.ok([...state.needs.values()].filter((need) => need.source?.kind === "predictive").length >= 3);
});

test("rolling candidates keep task origin and can be served to a Need", async () => {
  const app = makeApp({ reflex2: { enabled: true } });
  await app.onAgentCreated(agent, "startup");
  const state = app.store.get("session-test");
  app.noteActivation({ state, facts: [fact], need: null, mode: "active", lane: "task", source: "initial-recall" });
  const entry = state.rollingPool.snapshot().find((item) => item.statement === fact.statement);
  assert.equal(entry.origin, "predictive");
  assert.ok(entry.whyEntered.includes("initial-recall"));
  const need = makeNeed({ id: "need-pool", question: "固件版本和 COM15 有关吗", entities: ["COM15"] });
  state.needs.set(need.id, need);
  const view = app.view(state, "active");
  const applied = app.applyRollingCandidates(state, view, [need], 1);
  assert.equal(applied, 1);
  assert.equal(app.candidatesFor(view, need.id, 1).length, 1);
});

test("retention recovery creates a new Need only for a lost fact", async () => {
  const app = makeApp({ reflex2: { enabled: true } });
  await app.onAgentCreated(agent, "startup");
  const user = msg("必须用 COM15 烧录，固件版本是多少？");
  const d = await app.onPreStep({ agent, turn: 1, step: 1, messages: [user] }, { kind: "enter", messages: [user] });
  const injection = d.messages[1];
  app.onSessionEvent({ id: "session-test" }, { type: "user/message", seq: 9, surfaceOp: "append", data: { id: injection.id } });
  app.onSessionEvent({ id: "session-test" }, { type: "compaction/start", seq: 30, data: { compactionId: "c-r2", turn: 1 } });
  app.onSessionEvent({ id: "session-test" }, {
    type: "compaction/summary", seq: 31,
    data: { compactionId: "c-r2", summary: [{ type: "text", text: "这段摘要完全不包含固件串口相关的任何信息，只是压缩说明。" }], shadowedSeqs: [9], shadowedRange: { start: 20, end: 10 } }
  });
  app.onSessionEvent({ id: "session-test" }, {
    type: "user/message", seq: 32, surfaceOp: { op: "replace", startSeq: 20, endSeq: 10 },
    sourceEventSeqs: [30, 31], data: { id: "checkpoint-r2" }
  });
  const state = app.store.get("session-test");
  assert.equal(state.compactionEpochs.length, 1);
  assert.equal(state.lastCompactionEpoch.retention[0].retention, "lost");
  const recovered = [...state.needs.values()].filter((need) => need.recoveryReason === "compaction_retention");
  assert.equal(recovered.length, 1);
  assert.equal(recovered[0].recoveryFactId, fact.id);
  assert.equal(state.candidates.get(recovered[0].id).facts[0].id, fact.id);
  const step3 = await app.onPreStep({ agent, turn: 1, step: 3, messages: [] }, { kind: "enter", messages: [] });
  assert.equal(step3.messages.length, 1, "a lost fact is re-injected after compaction");
  assert.match(JSON.stringify(step3.messages[0].content), /FREF2-001|COM15/);
});

test("a fully retained fact does not create a recovery Need", async () => {
  const app = makeApp({ reflex2: { enabled: true } });
  await app.onAgentCreated(agent, "startup");
  const user = msg("必须用 COM15 烧录，固件版本是多少？");
  const d = await app.onPreStep({ agent, turn: 1, step: 1, messages: [user] }, { kind: "enter", messages: [user] });
  const injection = d.messages[1];
  app.onSessionEvent({ id: "session-test" }, { type: "user/message", seq: 9, surfaceOp: "append", data: { id: injection.id } });
  app.onSessionEvent({ id: "session-test" }, { type: "compaction/start", seq: 30, data: { compactionId: "c-r3", turn: 1 } });
  app.onSessionEvent({ id: "session-test" }, {
    type: "compaction/summary", seq: 31,
    data: {
      compactionId: "c-r3",
      summary: [{ type: "text", text: fact.statement + " 来源 " + fact.sourceUri }],
      shadowedSeqs: [9], shadowedRange: { start: 20, end: 10 }
    }
  });
  app.onSessionEvent({ id: "session-test" }, {
    type: "user/message", seq: 32, surfaceOp: { op: "replace", startSeq: 20, endSeq: 10 },
    sourceEventSeqs: [30, 31], data: { id: "checkpoint-r3" }
  });
  const state = app.store.get("session-test");
  assert.equal(state.lastCompactionEpoch.retention[0].retention, "retained_full");
  assert.equal([...state.needs.values()].filter((need) => need.recoveryReason === "compaction_retention").length, 0);
  const step3 = await app.onPreStep({ agent, turn: 1, step: 3, messages: [] }, { kind: "enter", messages: [] });
  assert.equal(step3.messages.length, 0, "a fully retained fact is not re-injected");
});

test("assistant message usage is accumulated exactly once", async () => {
  const app = makeApp();
  await app.onAgentCreated(agent, "startup");
  const event = { type: "assistant/message", seq: 17, data: {
    turn: 1, step: 1,
    message: { id: "assistant-1", role: "assistant", content: [{ type: "text", text: "done" }] },
    usage: { inputTokens: 100, outputTokens: 10, totalTokens: 110 }
  } };
  app.onSessionEvent({ id: "session-test" }, event);
  app.onSessionEvent({ id: "session-test" }, event);
  const state = app.store.get("session-test");
  assert.equal(state.usage.requests, 1);
  assert.equal(state.usage.inputTokens, 100);
  assert.equal(state.usage.outputTokens, 10);
  assert.equal(state.usage.totalTokens, 110);
});

test("turn stopping records provider usage from tokenMeter.measure", async () => {
  const app = new MemoryReflexApp(
    { get: (name) => name === "tokenMeter" ? { measure: () => ({
      baseline: { kind: "usage", tokens: 900, usage: { inputTokens: 800, outputTokens: 100, totalTokens: 900 } },
      totalTokens: 925, surfaceTokens: 925, surfaceDeltaTokens: 25, logRevision: 42
    }) } : null },
    makeConfig(),
    { router: fakeRouter() }
  );
  const records = [];
  app.loggers.decisions.write = (kind, fields) => records.push({ kind, ...fields });
  const sessionAgent = { id: "session-test", session: { id: "session-test" } };
  await app.onAgentCreated(sessionAgent, "startup");
  app.onTurnStopping(sessionAgent, 1);
  const usage = records.find((r) => r.kind === "token_usage");
  assert.equal(usage.baselineKind, "usage");
  assert.equal(usage.baselineTokens, 900);
  assert.equal(usage.totalTokens, 925);
  const stopping = records.find((r) => r.kind === "turn_stopping");
  assert.equal(stopping.tokenUsageKind, "usage");
});

test("prefetch on tool start does not touch the current tool or ledger", async () => {
  const app = makeApp();
  await app.onAgentCreated(agent, "startup");
  await app.onToolStart({ agent, name: "pwsh", arguments: JSON.stringify({ command: "flash firmware" }) });
  assert.equal(app.ledger.records.length, 0);
  assert.equal(app.budget.pendingTokens("session-test"), 0);
});

test("switching active to off stops new injections and preserves committed history", async () => {
  const app = makeApp();
  await app.onAgentCreated(agent, "startup");
  const user = msg("必须用 COM15 烧录，固件版本是多少？");
  const d = await app.onPreStep({ agent, turn: 1, step: 1, messages: [user] }, { kind: "enter", messages: [user] });
  const injection = d.messages[1];
  app.onSessionEvent({ id: "session-test" }, { type: "user/message", seq: 9, surfaceOp: "append", data: { id: injection.id } });
  assert.equal(app.ledger.records.length, 1);
  app.mode = "off";
  const next = msg("还要注意什么条件？");
  const d2 = await app.onPreStep({ agent, turn: 2, step: 2, messages: [next] }, { kind: "enter", messages: [next] });
  assert.equal(d2.messages.length, 1);
  assert.equal(app.ledger.records.length, 1, "history is not retracted");
  assert.equal(app.budget.pendingTokens("session-test"), 0);
});

test("off mode does nothing", async () => {
  const app = makeApp({ mode: "off" });
  await app.onAgentCreated(agent, "startup");
  const user = msg("必须用 COM15 烧录");
  const d = await app.onPreStep({ agent, turn: 1, step: 1, messages: [user] }, { kind: "enter", messages: [user] });
  assert.equal(d.messages.length, 1);
  assert.equal(app.store.get("session-test").needs.size, 0);
});

test("sessions are isolated: injection for one agent never leaks to another", async () => {
  const app = makeApp();
  const a = { id: "session-a" };
  const b = { id: "session-b" };
  await app.onAgentCreated(a, "startup");
  await app.onAgentCreated(b, "startup");
  const user = msg("必须用 COM15 烧录，固件版本是多少？");
  const da = await app.onPreStep({ agent: a, turn: 1, step: 1, messages: [user] }, { kind: "enter", messages: [user] });
  const db = await app.onPreStep({ agent: b, turn: 1, step: 1, messages: [] }, { kind: "enter", messages: [] });
  assert.equal(da.messages.length, 2);
  assert.equal(db.messages.length, 0);
  app.onSessionEvent({ id: "session-a" }, { type: "user/message", seq: 3, surfaceOp: "append", data: { id: da.messages[1].id } });
  assert.equal(app.ledger.totalTokens("session-a") > 0, true);
  assert.equal(app.ledger.totalTokens("session-b"), 0);
});

test("a disposed agent releases pending reservations and state", async () => {
  const app = makeApp();
  const a = { id: "session-dispose" };
  await app.onAgentCreated(a, "startup");
  const user = msg("必须用 COM15 烧录");
  const d = await app.onPreStep({ agent: a, turn: 1, step: 1, messages: [user] }, { kind: "enter", messages: [user] });
  assert.equal(d.messages.length, 2);
  assert.ok(app.budget.pendingTokens("session-dispose") > 0);
  await app.onDisposed(a);
  assert.equal(app.budget.pendingTokens("session-dispose"), 0);
  assert.equal(app.store.get("session-dispose"), null);
});

test("subagent child is disabled by default and never injects", async () => {
  const app = makeApp();
  const child = { id: "session-child", session: { header: { origin: "subagent", parentSession: "session-parent", delegationDepth: 1 } } };
  await app.onAgentCreated(child, "startup");
  const state = app.store.get("session-child");
  assert.equal(state.disabled, true);
  assert.match(state.disabledReason, /origin:subagent/);
  const user = msg("必须用 COM15 烧录，固件版本是多少？");
  const d = await app.onPreStep({ agent: child, turn: 1, step: 1, messages: [user] }, { kind: "enter", messages: [user] });
  assert.equal(d.messages.length, 1);
  assert.equal(state.needs.size, 0);
  await app.onToolStart({ agent: child, name: "pwsh", arguments: JSON.stringify({ command: "flash firmware" }) });
  assert.equal(state.needs.size, 0);
  assert.equal(app.ledger.records.length, 0);
});

test("subagent child can be explicitly allowed with multiAgent.childMode=inherit", async () => {
  const app = makeApp({ multiAgent: { childMode: "inherit" } });
  const child = { id: "session-child-inherit", session: { header: { delegationDepth: 1 } } };
  await app.onAgentCreated(child, "startup");
  const state = app.store.get("session-child-inherit");
  assert.equal(state.disabled, false);
  const user = msg("必须用 COM15 烧录，固件版本是多少？");
  const d = await app.onPreStep({ agent: child, turn: 1, step: 1, messages: [user] }, { kind: "enter", messages: [user] });
  assert.equal(d.messages.length, 2);
});

test("tokenMeter context window is read from the agent session", async () => {
  const ctx = { get: (name) => name === "tokenMeter" ? { contextPressure: () => ({ pressureTokens: 1000, projectedTokens: 1200, contextWindow: 64000 }) } : null };
  const app = new MemoryReflexApp(ctx, makeConfig(), { router: fakeRouter() });
  const a = { id: "session-meter", session: { id: "session-meter" } };
  await app.onAgentCreated(a, "startup");
  assert.equal(app.budget.sessionCap("session-meter"), 3200);
});

test("assistant reference creates feedback and closes a partially satisfied need", async () => {
  const app = makeApp();
  await app.onAgentCreated(agent, "startup");
  const user = msg("必须用 COM15 烧录，固件版本是多少？");
  const d = await app.onPreStep({ agent, turn: 1, step: 1, messages: [user] }, { kind: "enter", messages: [user] });
  const injection = d.messages[1];
  const state = app.store.get("session-test");
  assert.equal([...state.needs.values()][0].status, "partially_satisfied");
  app.onSessionEvent({ id: "session-test" }, { type: "user/message", seq: 9, surfaceOp: "append", data: { id: injection.id } });
  app.onSessionEvent({ id: "session-test" }, {
    type: "assistant/message", seq: 10,
    data: { turn: 1, step: 1, message: { role: "assistant", content: [{ type: "text", text: "按 F001 使用 COM15。" }] } }
  });
  assert.ok([...state.injections.values()][0].feedback);
  app.onTurnStopping(agent, 1);
  assert.equal([...state.needs.values()][0].status, "satisfied");
  assert.equal([...state.needs.values()][0].closedBy, "feedback");
});

test("persistence restores ledger and avoids re-injecting the same fact", async () => {
  const dir = mkdtempSync("D:/OpenVikingData/_work/test-app-persist-");
  const overrides = { persistence: { enabled: true, dir } };
  const app = makeApp(overrides);
  const a = { id: "session-persist" };
  await app.onAgentCreated(a, "startup");
  const user = msg("必须用 COM15 烧录，固件版本是多少？");
  const d = await app.onPreStep({ agent: a, turn: 1, step: 1, messages: [user] }, { kind: "enter", messages: [user] });
  assert.equal(d.messages.length, 2);
  app.onSessionEvent({ id: "session-persist" }, { type: "user/message", seq: 12, surfaceOp: "append", data: { id: d.messages[1].id } });
  await app.onDisposed(a);

  const app2 = makeApp(overrides);
  await app2.onAgentCreated(a, "startup");
  const restored = app2.store.get("session-persist");
  assert.equal(restored.injectedSeqs.get(d.messages[1].id), 12);
  assert.ok(app2.ledger.totalTokens("session-persist") > 0);
  const d2 = await app2.onPreStep({ agent: a, turn: 2, step: 2, messages: [user] }, { kind: "enter", messages: [user] });
  assert.equal(d2.messages.length, 1, "restored injected fact must not be injected again");
});

test("candidates expire at their availability step and are not selected later", async () => {
  const app = makeApp();
  await app.onAgentCreated(agent, "startup");
  const state = app.store.get("session-test");
  const need = { id: "need-ttl", question: "固件版本", gap: { type: "version" }, entities: ["COM15"], status: "open" };
  state.needs.set(need.id, need);
  state.candidates.set(need.id, { facts: [makeFact({ statement: "固件 v1.4 需要串口 COM15。" })], expiresAtStep: 3 });
  assert.equal(app.candidatesFor(state, need.id, 2).length, 1);
  assert.equal(app.candidatesFor(state, need.id, 3).length, 1);
  assert.equal(app.candidatesFor(state, need.id, 4).length, 0);
  assert.equal(app.candidatesFor(state, need.id, 9).length, 0);
});

test("compaction recovery re-injects only conditions and evidence, not the conclusion", async () => {
  const app = makeApp({ memory: { compactionRecovery: true, recoveryTtlSteps: 2 } });
  await app.onAgentCreated(agent, "startup");
  const state = app.store.get("session-test");
  const fact = makeFact({
    id: "F900",
    statement: "固件 v1.4 需要串口 COM15。",
    conditions: ["温度低于 10°C"],
    entities: ["COM15", "v1.4"],
    answersGap: ["version", "parameter"]
  });
  const need = {
    id: "need-recover", kind: "constraint", question: "固件 v1.4 需要串口 COM15 吗？",
    entities: ["COM15"], gap: { type: "version" }, blocking: true, status: "open",
    epoch: 0, createdAtStep: 0, injectionCount: 0, answerCount: 0
  };
  state.facts.set(fact.id, fact);
  state.needs.set(need.id, need);
  state.candidates.set(need.id, { facts: [fact], expiresAtStep: 5 });

  const first = await app.onPreStep({ agent, turn: 1, step: 1, messages: [] }, { kind: "enter", messages: [] });
  assert.equal(first.messages.length, 1);
  const injection = first.messages[0];
  app.onSessionEvent({ id: "session-test" }, { type: "user/message", seq: 12, surfaceOp: "append", data: { id: injection.id, role: "user", source: injection.source } });
  assert.equal(state.needs.get(need.id).status, "partially_satisfied");

  app.onSessionEvent({ id: "session-test" }, {
    type: "user/message", seq: 22,
    surfaceOp: { op: "replace", startSeq: 9, endSeq: 21 },
    data: { role: "user", source: { kind: "compaction" }, content: [{ type: "text", text: "摘要：COM15 烧录已确认，温度条件丢失。" }] }
  });
  assert.equal(state.epoch, 1);
  const recovered = [...state.needs.values()].find((n) => n.recoveryOf === need.id);
  assert.ok(recovered);
  assert.equal(recovered.status, "open");

  const second = await app.onPreStep({ agent, turn: 1, step: 2, messages: [] }, { kind: "enter", messages: [] });
  assert.equal(second.messages.length, 1);
  const text = second.messages[0].content[0].text;
  assert.match(text, /恢复条件\/证据（不重复结论）/);
  assert.match(text, /条件：温度低于 10°C/);
  assert.doesNotMatch(text, /固件 v1\.4 需要串口 COM15。/);
  app.onSessionEvent({ id: "session-test" }, { type: "user/message", seq: 23, surfaceOp: "append", data: { id: second.messages[0].id, role: "user", source: second.messages[0].source } });
  assert.equal(app.ledger.records.length, 2, "recovery injection is charged to the same ledger");
});

async function injectForRecovery(app, kind) {
  await app.onAgentCreated(agent, "startup");
  const state = app.store.get("session-test");
  const fact = makeFact({ id: "F901", statement: "固件 v1.4 需要串口 COM15。", conditions: ["温度低于 10°C"], entities: ["COM15"] });
  const need = { id: "need-neg", kind, question: "固件 v1.4 需要串口 COM15 吗？", entities: ["COM15"], gap: { type: "version" }, blocking: true, status: "open", epoch: 0, createdAtStep: 0, injectionCount: 0 };
  state.facts.set(fact.id, fact);
  state.needs.set(need.id, need);
  state.candidates.set(need.id, { facts: [fact], expiresAtStep: 5 });
  const d = await app.onPreStep({ agent, turn: 1, step: 1, messages: [] }, { kind: "enter", messages: [] });
  app.onSessionEvent({ id: "session-test" }, { type: "user/message", seq: 12, surfaceOp: "append", data: { id: d.messages[0].id, role: "user", source: d.messages[0].source } });
  return { state, need };
}

test("recovery is limited to constraint/recovery needs and requires an entity in the summary", async () => {
  const knowledge = makeApp();
  const k = await injectForRecovery(knowledge, "knowledge");
  knowledge.onSessionEvent({ id: "session-test" }, { type: "user/message", seq: 22, surfaceOp: { op: "replace", startSeq: 9, endSeq: 21 }, data: { role: "user", source: { kind: "compaction" }, content: [{ type: "text", text: "摘要：COM15 已确认。" }] } });
  assert.equal([...k.state.needs.values()].some((n) => n.recoveryOf === k.need.id), false);

  const unknownEntity = makeApp();
  const u = await injectForRecovery(unknownEntity, "constraint");
  unknownEntity.onSessionEvent({ id: "session-test" }, { type: "user/message", seq: 22, surfaceOp: { op: "replace", startSeq: 9, endSeq: 21 }, data: { role: "user", source: { kind: "compaction" }, content: [{ type: "text", text: "摘要：天气晴朗。" }] } });
  assert.equal([...u.state.needs.values()].some((n) => n.recoveryOf === u.need.id), false);
});
test("tier2 verdict can admit a fact the rule gate would reject", async () => {
  const calls = [];
  const assessor = {
    enabled: true,
    assess: async ({ need, fact }) => {
      calls.push({ need: need.id, fact: fact.id });
      return { ok: true, confidence: 0.95, method: "tier2" };
    }
  };
  const factNoGap = makeFact({
    statement: "固件 v1.4 需要串口 COM15。",
    answersGap: ["counterexample"],
    entities: ["COM15", "v1.4"]
  });
  const app = makeApp(
    { tier2: { enabled: true, endpoint: "http://127.0.0.1:9/v1" } },
    { assessor, router: fakeRouter([{ parsed: { facts: [factNoGap] } }]) }
  );
  await app.onAgentCreated(agent, "startup");
  const user = msg("必须用 COM15 烧录，固件版本是多少？");
  const d = await app.onPreStep({ agent, turn: 1, step: 1, messages: [user] }, { kind: "enter", messages: [user] });
  assert.equal(calls.length, 1, "one tier2 call for the need");
  assert.equal(d.messages.length, 2, "tier2 coverage admits the fact despite no declared gap");
});

test("tier2 negative verdict blocks a fact the rule gate would accept", async () => {
  const assessor = {
    enabled: true,
    assess: async () => ({ ok: false, confidence: 0.9, method: "tier2" })
  };
  const app = makeApp(
    { tier2: { enabled: true, endpoint: "http://127.0.0.1:9/v1" } },
    { assessor, router: fakeRouter([{ parsed: { facts: [fact] } }]) }
  );
  await app.onAgentCreated(agent, "startup");
  const user = msg("COM15 固件版本是多少？");
  const d = await app.onPreStep({ agent, turn: 1, step: 1, messages: [user] }, { kind: "enter", messages: [user] });
  assert.equal(d.messages.length, 1, "negative tier2 verdict must abstain for the only need");
});

test("a blocking need admitted by a tool error gets the one bounded sync recall", async () => {
  const captured = [];
  let syncCalls = 0;
  let asyncCalls = 0;
  const router = {
    recall: async ({ sync }) => {
      if (sync) syncCalls++; else asyncCalls++;
      return { route: "B", items: [], documents: [{ parsed: { facts: [] } }], errors: [], degraded: false };
    }
  };
  const app = new MemoryReflexApp({ get: () => null }, makeConfig(), {
    router,
    recall: { schedule: () => ({ taskId: "task-stub" }), cancelAll() {}, cancelSession() {} },
    decisionLogger: { write: (kind, fields) => captured.push({ kind, fields }) }
  });
  await app.onAgentCreated(agent, "startup");
  await app.onToolResult(
    { agent, name: "pwsh", callId: "call-1", arguments: "{}" },
    { isError: true, content: [{ type: "text", text: "[stderr]\nException: cannot open COM15: access denied" }] }
  );
  const admitted = captured.filter((e) => e.kind === "need_admitted");
  assert.equal(admitted.length, 1);
  assert.equal(admitted[0].fields.stimulus, "tool-result");
  assert.equal(admitted[0].fields.blocking, true);
  assert.equal(admitted[0].fields.longMessage, null, "tool results are not user messages");
  assert.ok(admitted[0].fields.questionChars > 0);

  const d2 = await app.onPreStep({ agent, turn: 1, step: 2, messages: [] }, { kind: "enter", messages: [] });
  assert.equal(syncCalls, 1, "the pending blocking need must be answered synchronously");
  assert.ok(asyncCalls <= 1, "the tool-result prefetch stays asynchronous and never replaces the sync path");
  assert.equal(d2.messages.length, 0, "empty candidates must not produce an injection");

  await app.onToolResult(
    { agent, name: "pwsh", callId: "call-2", arguments: "{}" },
    { isError: true, content: [{ type: "text", text: "[stderr]\nException: burn failed: device busy" }] }
  );
  await app.onPreStep({ agent, turn: 1, step: 3, messages: [] }, { kind: "enter", messages: [] });
  assert.equal(syncCalls, 1, "the second sync attempt in the same turn must be refused by budget");
  assert.ok(captured.some((e) => e.kind === "sync_budget_exhausted"));
});

test("recovers an injection whose snapshot was lost between publish and save", async () => {
  const dir = mkdtempSync(join(tmpdir(), "reflex-crash-"));
  const overrides = { persistence: { enabled: true, dir, ttlSec: 3600 } };
  const crashFact = makeFact({ id: "Fabc123", nativeId: "F901", statement: "固件 v1.4 需要串口 COM15。", answersGap: ["version", "parameter"] });
  const app1 = new MemoryReflexApp({ get: () => null }, makeConfig(overrides), { router: fakeRouter([{ parsed: { facts: [crashFact] } }]) });
  await app1.onAgentCreated(agent, "startup");
  const user = msg("必须用 COM15 烧录，固件版本是多少？");
  const d1 = await app1.onPreStep({ agent, turn: 1, step: 1, messages: [user] }, { kind: "enter", messages: [user] });
  assert.equal(d1.messages.length, 2);
  const injection = d1.messages[1];
  app1.onSessionEvent({ id: "session-test" }, { type: "user/message", seq: 12, surfaceOp: "append", data: { id: injection.id } });
  assert.ok(app1.persistence.load("session-test"));

  // SIGKILL window: the message is permanent in the session, the snapshot is gone.
  const { readdirSync, unlinkSync } = await import("node:fs");
  for (const f of readdirSync(dir)) unlinkSync(join(dir, f));

  const decisions = [];
  const log = [{ type: "user/message", seq: 12, surfaceOp: "append", data: { ...injection, content: injection.content } }];
  const resumed = { id: "session-test", session: { log } };
  const app2 = new MemoryReflexApp({ get: () => null }, makeConfig(overrides), {
    router: fakeRouter([{ parsed: { facts: [crashFact] } }]),
    decisionLogger: { write: (kind, fields) => decisions.push({ kind, fields }) }
  });
  await app2.onAgentCreated(resumed, "resume");
  const recovered = decisions.find((d) => d.kind === "state_recovered_from_surface");
  assert.ok(recovered, "state must be rebuilt from the session surface");
  assert.equal(recovered.fields.injections, 1);
  assert.equal(app2.store.get("session-test").injections.size, 1);
  assert.equal(app2.ledger.records.length, 1, "recovered rent must be accounted");

  const d2 = await app2.onPreStep({ agent: resumed, turn: 2, step: 1, messages: [user] }, { kind: "enter", messages: [user] });
  assert.equal(d2.messages.length, 1, "a fact already visible in the session must not be injected again");
  const decided = decisions.filter((d) => d.kind === "pre_step_decision").pop();
  assert.equal(decided.fields.decision, "abstain");
  const reasons = decided.fields.abstained.map((a) => a.reason);
  assert.ok(reasons.length > 0);
  assert.ok(reasons.every((reason) => reason === "already_injected"), JSON.stringify(reasons));
});

test("a tool error injects the failure-cause fact at the next step with no new user message", async () => {
  const causeFact = makeFact({
    id: "Fc631569c41", nativeId: "F006",
    statement: "COM15 打开失败的常见原因是串口被另一个进程占用。",
    answersGap: ["failure_cause"], entities: ["COM15"]
  });
  const app = new MemoryReflexApp({ get: () => null }, makeConfig({ select: { grounding: true } }), {
    router: { recall: async () => ({ route: "B", items: [], documents: [{ parsed: { facts: [causeFact] } }], errors: [], degraded: false }) }
  });
  await app.onAgentCreated(agent, "startup");
  const user = msg("COM15 打不开怎么办？");
  await app.onPreStep({ agent, turn: 1, step: 1, messages: [user] }, { kind: "enter", messages: [user] });
  await app.onToolResult(
    { agent, name: "pwsh", callId: "call-com15", arguments: "{}" },
    { isError: true, content: [{ type: "text", text: "[stderr]\nException: cannot open COM15: access denied" }] }
  );
  const state = app.store.get("session-test");
  const need = [...state.needs.values()].find((n) => n.source?.type === "tool-result");
  assert.ok(need, "the tool error must admit a recovery need");
  assert.deepEqual(need.entities.slice(0, 1), ["COM15"], "task entities lead the tool-result entities");

  const d2 = await app.onPreStep({ agent, turn: 1, step: 2, messages: [] }, { kind: "enter", messages: [user] });
  assert.equal(d2.messages.length, 2, "the tool result alone must trigger the injection");
  const block = d2.messages[1].content.map((p) => p.text).join("");
  assert.ok(block.includes("COM15"));
  assert.ok(block.includes("F006") || block.includes("Fc631569c41"));
});

test("shadow coverage comparison records all modes without injecting", async () => {
  const captured = [];
  const app = makeApp({ mode: "shadow", coverageComparison: { enabled: true } }, {
    decisionLogger: { write: (kind, fields) => captured.push({ kind, fields }) }
  });
  await app.onAgentCreated(agent, "startup");
  const user = msg("必须用 COM15 烧录，固件版本是多少？");
  const d = await app.onPreStep({ agent, turn: 1, step: 1, messages: [user] }, { kind: "enter", messages: [user] });
  assert.equal(d.messages.length, 1, "shadow comparison must not inject");
  assert.equal(app.ledger.records.length, 0);
  const row = captured.find((entry) => entry.kind === "coverage_comparison");
  assert.ok(row, "comparison must be logged");
  const modes = Object.fromEntries(row.fields.results.map((r) => [r.mode, r]));
  assert.equal(modes.inferred.status, "ok");
  assert.equal(modes.strict.status, "ok");
  assert.equal(modes.tier2.status, "unavailable");
  assert.equal(typeof row.fields.disagree, "boolean");
  assert.ok(row.fields.results.every((r) => r.status !== "ok" || Array.isArray(r.groups)));
});

test("R5 passes only genuinely new technical entities from tool start", async () => {
  const captured = [];
  const app = makeApp({}, { decisionLogger: { write: (kind, fields) => captured.push({ kind, fields }) } });
  await app.onAgentCreated(agent, "startup");
  await app.onToolStart({ agent, name: "read", callId: "c1", arguments: JSON.stringify({ description: "brandNewWidgetAPI 的默认值和限制是什么？" }) });
  const admitted = captured.filter((e) => e.kind === "need_admitted");
  assert.equal(admitted.length, 1);
  assert.equal(admitted[0].fields.ruleId, "R5");
  assert.equal(admitted[0].fields.stimulus, "tool-start");
  assert.equal(admitted[0].fields.gap, "parameter");
});

test("R5 ignores a bare action summary", async () => {
  const captured = [];
  const app = makeApp({}, { decisionLogger: { write: (kind, fields) => captured.push({ kind, fields }) } });
  await app.onAgentCreated(agent, "startup");
  await app.onToolStart({ agent, name: "run_code", callId: "c2", arguments: JSON.stringify({ description: "Read shadow-window tool" }) });
  assert.equal(captured.filter((e) => e.kind === "need_admitted").length, 0);
});

test("R4 observes repeated tool failures, not repeated success", async () => {
  const captured = [];
  const app = makeApp({}, { decisionLogger: { write: (kind, fields) => captured.push({ kind, fields }) } });
  await app.onAgentCreated(agent, "startup");
  const call = { agent, name: "pwsh", arguments: JSON.stringify({ command: "same" }) };
  await app.onToolResult({ ...call, callId: "c1" }, { isError: true, content: [{ type: "text", text: "[stderr]\nException: cannot open COM15: access denied" }] });
  await app.onToolResult({ ...call, callId: "c2" }, { isError: true, content: [{ type: "text", text: "[stderr]\nException: cannot open COM15: access denied" }] });
  assert.ok(captured.some((e) => e.kind === "need_admitted" && e.fields.ruleId === "R4"));
});

test("R11 detects a value contradiction with a visible injected fact", async () => {
  const captured = [];
  const app = makeApp({}, { decisionLogger: { write: (kind, fields) => captured.push({ kind, fields }) } });
  await app.onAgentCreated(agent, "startup");
  const state = app.store.get("session-test");
  state.injections.set("m1", {
    needId: "need-old", messageId: "m1", seq: 9, compacted: false,
    facts: [{ id: "F1", revision: "r1", nativeId: "F001", statement: "captureToolMaxChars 默认值是 1000000。", entities: ["captureToolMaxChars"] }]
  });
  await app.onToolResult(
    { agent, name: "read", callId: "c1", arguments: "{}" },
    { isError: false, content: [{ type: "text", text: "captureToolMaxChars 默认值是 2000000。" }] }
  );
  const hit = captured.find((e) => e.kind === "need_admitted" && e.fields.ruleId === "R11");
  assert.ok(hit, "a changed value for the same setting is a counterevidence need");
});

test("R13 only fires for a novel successful observation when explicitly enabled", async () => {
  const captured = [];
  const app = makeApp({ need: { successfulToolObservation: true } }, { decisionLogger: { write: (kind, fields) => captured.push({ kind, fields }) } });
  await app.onAgentCreated(agent, "startup");
  const state = app.store.get("session-test");
  state.taskFrame = { question: "分析 OpenViking 配置限制" };
  state.taskSummary = "分析 OpenViking 配置限制";
  await app.onToolResult(
    { agent, name: "read", callId: "c1", arguments: "{}" },
    { isError: false, content: [{ type: "text", text: "发现 brandNewWidgetAPI 提供新的配置入口。" }] }
  );
  assert.ok(captured.some((e) => e.kind === "need_admitted" && e.fields.ruleId === "R13"));
});

test("a successful binding is admitted after the status guard runs", async () => {
  const captured = [];
  const app = makeApp({ need: { successfulToolObservation: "all" } }, { decisionLogger: { write: (kind, fields) => captured.push({ kind, fields }) } });
  await app.onAgentCreated(agent, "startup");
  const state = app.store.get("session-test");
  state.taskFrame = { question: "请检查这个端口为什么可能打不开？" };
  state.taskSummary = "请检查这个端口为什么可能打不开？";
  await app.onToolResult(
    { agent, name: "pwsh", callId: "c1", arguments: "{}" },
    { isError: false, content: [{ type: "text", text: "serial_port=COM15" }] }
  );
  assert.ok(captured.some((e) => e.kind === "need_admitted" && e.fields.ruleId === "R13"));
});

test("a delegated checkpoint is suppressed instead of becoming a task", async () => {
  const captured = [];
  const app = makeApp({}, { decisionLogger: { write: (kind, fields) => captured.push({ kind, fields }) } });
  await app.onAgentCreated(agent, "startup");
  const text = "[dsh-mnemon:delegated review] Bounded completed checkpoint\n[user/message] 锁屏再跑一次回归";
  const user = msg(text);
  await app.onPreStep({ agent, turn: 1, step: 1, messages: [user] }, { kind: "enter", messages: [user] });
  assert.equal(captured.filter((e) => e.kind === "need_admitted").length, 0);
  assert.ok(captured.some((e) => e.kind === "stimulus_suppressed" && e.fields.reason === "delegated_checkpoint"));
});

test("supplemental recall is suppressed without new evidence", async () => {
  const captured = [];
  let scheduled = 0;
  const app = new MemoryReflexApp({ get: () => null }, makeConfig(), {
    router: fakeRouter([]),
    recall: {
      schedule: () => { scheduled++; return { taskId: "t" + scheduled, promise: Promise.resolve({ ok: false }) }; },
      cancelAll() {}, cancelSession() {}
    },
    decisionLogger: { write: (kind, fields) => captured.push({ kind, fields }) }
  });
  await app.onAgentCreated(agent, "startup");
  const state = app.store.get("session-test");
  state.needs.set("need-x", makeNeed({ id: "need-x", status: "open" }));
  state.step = 2;
  app.onPostExecute({ agent }, {});
  await new Promise((resolve) => setImmediate(resolve));
  app.onPostExecute({ agent }, {});
  assert.equal(scheduled, 1);
  assert.ok(captured.some((e) => e.kind === "recall_suppressed" && e.fields.why === "no_new_evidence"));
});

test("R9 turns a compaction into a condition need", async () => {
  const captured = [];
  const app = makeApp({}, { decisionLogger: { write: (kind, fields) => captured.push({ kind, fields }) } });
  await app.onAgentCreated(agent, "startup");
  const state = app.store.get("session-test");
  state.taskFrame = { question: "继续烧录 BS21E" };
  state.taskSummary = "继续烧录 BS21E";
  state.injectedSeqs.set("m-old", 12);
  state.injections.set("m-old", {
    needId: "need-old", messageId: "m-old", seq: 12, compacted: false,
    facts: [{ id: "F1", revision: "r1", nativeId: "F001", statement: "必须释放 COM15 后再烧录。" }]
  });
  app.onSessionEvent({ id: "session-test" }, {
    type: "user/message", seq: 30,
    surfaceOp: { op: "replace", startSeq: 9, endSeq: 21 },
    data: { summary: [{ type: "text", text: "上下文压缩：串口占用与固件版本条件已丢失。" }] }
  });
  assert.ok(captured.some((e) => e.kind === "compaction_observed" && e.fields.compacted === 1));
  assert.ok(captured.some((e) => e.kind === "need_admitted" && e.fields.ruleId === "R9"));
});

test("a delegated task never creates a success-observation need", async () => {
  const captured = [];
  const app = makeApp({}, { decisionLogger: { write: (kind, fields) => captured.push({ kind, fields }) } });
  await app.onAgentCreated(agent, "startup");
  const state = app.store.get("session-test");
  state.taskFrame = { question: "你是 Phase 5.9.1 的实现 subagent。", delegated: true };
  state.taskSummary = state.taskFrame.question;
  await app.onToolResult(
    { agent, name: "read", callId: "c1", arguments: "{}" },
    { isError: false, content: [{ type: "text", text: "发现 brandNewWidgetAPI 的新行为。" }] }
  );
  assert.equal(captured.filter((e) => e.kind === "need_admitted" && e.fields.ruleId === "R13").length, 0);
});

test("an exhausted sync budget is not retried for every blocking need", async () => {
  const captured = [];
  let scheduled = 0;
  const app = new MemoryReflexApp({ get: () => null }, makeConfig(), {
    router: fakeRouter([]),
    recall: { schedule: () => { scheduled++; return { taskId: "t", promise: Promise.resolve({}) }; }, cancelAll() {}, cancelSession() {} },
    decisionLogger: { write: (kind, fields) => captured.push({ kind, fields }) }
  });
  await app.onAgentCreated(agent, "startup");
  const state = app.store.get("session-test");
  state.turn = 1;
  state.syncTurnExhausted = true;
  state.needs.set("need-sync", makeNeed({ id: "need-sync", blocking: true }));
  await app.onPreStep({ agent, turn: 1, step: 1, messages: [] }, { kind: "enter", messages: [] });
  assert.ok(captured.some((e) => e.kind === "sync_turn_suppressed" && e.fields.why === "budget_exhausted"));
  assert.equal(scheduled, 0);
});


test("decision frame and fact ranking are actual pre-step inputs, not audit-only", async () => {
  const captured = [];
  const app = makeApp({}, { decisionLogger: { write: (kind, fields) => captured.push({ kind, fields }) } });
  await app.onAgentCreated(agent, "startup");
  const user = msg("必须用 COM15 烧录，固件版本是多少？");
  const d = await app.onPreStep({ agent, turn: 1, step: 1, messages: [user] }, { kind: "enter", messages: [user] });
  assert.equal(d.messages.length, 2);
  const frames = captured.filter((entry) => entry.kind === "decision_frame");
  const frame = frames.at(-1);
  assert.ok(frame, "decision_frame must be logged");
  assert.match(frame.fields.pendingDecision ?? "", /回答或推进/);
  const pre = captured.find((entry) => entry.kind === "pre_step_decision");
  assert.ok(pre.fields.decisionFrame, "pre-step audit must carry the frame summary");
  assert.ok(pre.fields.decisionFrame.required >= 1, "the admitted need must be reflected before selection");
  assert.ok(pre.fields.needs.every((n) => n.decisionId));
  assert.equal(pre.fields.needs[0].decisionId, pre.fields.decisionFrame.decisionKey, "admitted need must point at the current decision");
  const rank = captured.find((entry) => entry.kind === "fact_ranking");
  assert.ok(rank, "fact ranking must run before selection");
  assert.ok(rank.fields.top.length >= 1);
  assert.equal(typeof rank.fields.top[0].score, "number");
});

test("multi-project recall reads the session scope and an allowlisted task-basis scope", async () => {
  const calls = [];
  const scopedFact = (scopeUri, statement) => makeFact({ id: "F-" + scopeUri.split("/").at(-2), statement, scopeUri, sourceUri: scopeUri });
  const router = {
    recall: async ({ needId }) => { calls.push({ scope: "test-project", needId }); return { route: "B", items: [{ uri: "viking://user/admin/memories/topics/test-project/a.md" }], documents: [{ parsed: { facts: [scopedFact("viking://user/admin/memories/topics/test-project/", "alpha 项目的流程是 A。")] } }], errors: [], degraded: false }; },
    withScope(scopeUri) {
      return { recall: async ({ needId }) => { calls.push({ scope: scopeUri, needId }); return { route: "B", items: [{ uri: scopeUri + "b.md" }], documents: [{ parsed: { facts: [scopedFact(scopeUri, "beta 项目的历史是 B。")] } }], errors: [], degraded: false }; } };
    }
  };
  const app = new MemoryReflexApp({ get: () => null }, makeConfig({ scope: { project: "test-project", mode: "multi-project", allowCrossProject: true, projects: ["beta"] } }), { router });
  await app.onAgentCreated(agent, "startup");
  const state = app.store.get("session-test");
  const view = app.view(state, "active");
  const need = makeNeed({ id: "need-multi", question: "beta 项目的历史和 alpha 的流程是什么？", effectiveScopeUris: [] });
  const out = await app.recallFor({ state, view, need, mode: "active", reason: "test", sync: false });
  assert.equal(calls.length, 2);
  assert.deepEqual(need.effectiveScopeUris, ["viking://user/admin/memories/topics/test-project/", "viking://user/admin/memories/topics/beta/"]);
  assert.equal(out.facts.length, 2);
  assert.ok(out.facts.some((f) => f.scopeUri.includes("/beta/")));
  const { readFileSync } = await import("node:fs");
  const { join } = await import("node:path");
  const rows = readFileSync(join(app.config.audit.dir, "decisions.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line));
  const scopes = rows.find((r) => r.kind === "effective_scopes");
  assert.ok(scopes && scopes.scopes.length === 2);
});

test("feedback handoff records a persisted injection and a citation without write authority", async () => {
  const dir = mkdtempSync(join(tmpdir(), "reflex-handoff-"));
  const app = makeApp({ feedback: { handoff: { enabled: true, dir } } });
  await app.onAgentCreated(agent, "startup");
  const user = msg("必须用 COM15 烧录，固件版本是多少？");
  const d = await app.onPreStep({ agent, turn: 1, step: 1, messages: [user] }, { kind: "enter", messages: [user] });
  assert.equal(d.messages.length, 2);
  const injection = d.messages[1];
  assert.equal(app.ledger.records.length, 0, "handoff must not be recorded before persistence");
  app.onSessionEvent({ id: "session-test" }, {
    type: "user/message", seq: 9, surfaceOp: "append",
    data: { id: injection.id, role: "user", source: injection.source }
  });
  const file = join(dir, "reflex-feedback.jsonl");
  let events = readFileSync(file, "utf8").trim().split("\n").map((line) => JSON.parse(line));
  assert.equal(events.length, 1);
  assert.equal(events[0].signal, "unknown");
  assert.equal(events[0].basis, "injected_persisted");
  assert.equal(events[0].observation.injection_seq, 9);
  assert.ok(events[0].observation.rent_tokens > 0);
  assert.equal(events[0].policy.read_only, true);
  assert.equal(events[0].policy.may_delete_facts, false);
  assert.equal(events[0].policy.may_promote_to_authority, false);
  app.onSessionEvent({ id: "session-test" }, {
    type: "assistant/message", data: {
      step: 2,
      message: { id: "a-1", role: "assistant", content: [{ type: "text", text: "根据 F001，烧录要使用 COM15。" }] }
    }
  });
  events = readFileSync(file, "utf8").trim().split("\n").map((line) => JSON.parse(line));
  const cited = events.find((event) => event.signal === "cited");
  assert.ok(cited, "a direct fact identity in the assistant text is a citation");
  assert.equal(cited.basis, "output_mentions_fact_identity");
  assert.equal(cited.fact.local_fact_id, "F001");
});


test("pre-step revalidation refreshes backend revisions and fails closed on error", async () => {
  const need = makeNeed({ id: "need-rev", kind: "knowledge", question: "max_concurrent 是多少？", gap: { type: "parameter" } });
  const revisioned = makeFact({ id: "F-rev", ksc: { relationRevision: "rel-1", riskRevision: 0 } });
  const view = { candidates: new Map([[need.id, { facts: [revisioned] }]]) };
  const state = { sessionId: "session-rev", step: 1, relationRevision: "rel-1", factApiRiskRevision: 0, revisionUnverified: false };
  let calls = 0;
  const factApi = {
    apiVersion: "v2", timeoutMs: 800,
    ensureReady: async ({ force }) => { calls += 1; assert.equal(force, true); return { generation: "gen-2", relationRevision: 2, riskRevision: 3 }; }
  };
  const app = makeApp({ retrieval: { factApi: { enabled: true } } }, { factApi });
  await app.refreshBackendRevisions({ state, open: [need], view });
  assert.equal(calls, 1);
  assert.equal(state.relationRevision, 2);
  assert.equal(state.factApiRiskRevision, 3);
  assert.equal(state.revisionUnverified, false);
  // A failed force read must not preserve a stale "verified" state.
  factApi.ensureReady = async () => { const e = new Error("health down"); e.code = "fact_api_unavailable"; throw e; };
  app.lastRevisionRefreshAt = 0;
  await app.refreshBackendRevisions({ state, open: [need], view });
  assert.equal(state.revisionUnverified, true);
  // A backend that omits a counter must not be read as "nothing changed".
  factApi.ensureReady = async () => ({ generation: "gen-3", relationRevision: null, riskRevision: null });
  app.lastRevisionRefreshAt = 0;
  await app.refreshBackendRevisions({ state, open: [need], view });
  assert.equal(state.revisionUnverified, false);
  assert.equal(state.relationRevisionUnverified, true);
  assert.equal(state.riskRevisionUnverified, true);
});

test("pre-step revalidation drops old fact-api candidates when the registry generation changes", async () => {
  const need = makeNeed({ id: "need-gen", kind: "knowledge", question: "max_concurrent 是多少？", gap: { type: "parameter" } });
  const oldFact = makeFact({ id: "F-old", origin: "fact-api", ksc: { relationRevision: "rel-1", riskRevision: 0, registryGeneration: "gen-1" } });
  const view = {
    facts: new Map([[oldFact.id, oldFact]]),
    candidates: new Map([[need.id, { facts: [oldFact] }]])
  };
  const state = { sessionId: "session-gen", step: 1, factApiGeneration: "gen-1", relationRevision: "rel-1", factApiRiskRevision: 0, revisionUnverified: false };
  const factApi = {
    apiVersion: "v2", timeoutMs: 800,
    ensureReady: async () => ({ generation: "gen-2", relationRevision: 1, riskRevision: 0 })
  };
  const app = makeApp({ retrieval: { factApi: { enabled: true } } }, { factApi });
  await app.refreshBackendRevisions({ state, open: [need], view });
  assert.equal(state.factApiGeneration, "gen-2");
  assert.equal(view.candidates.has(need.id), false, "old-generation candidates must not survive a registry switch");
  assert.equal(view.facts.has(oldFact.id), false);
});


test("async recall drops fact-api results from a previous generation", async () => {
  const need = makeNeed({ id: "need-async-gen", kind: "knowledge", question: "max_concurrent 是多少？", gap: { type: "parameter" } });
  const oldFact = makeFact({ id: "fact-old-gen", origin: "fact-api", apiGeneration: "gen-a", statement: "max_concurrent=2。" });
  const app = makeApp({}, { factApi: { apiVersion: "v2", lastHealth: { generation: "gen-a", relationRevision: 1 } } });
  await app.onAgentCreated(agent, "startup");
  const state = app.store.get("session-test");
  state.factApiGeneration = "gen-a";
  const view = app.view(state, "active");
  view.candidates.set(need.id, { needId: need.id, facts: [oldFact] });
  let scheduled = null;
  app.recall = { schedule: (opts) => { scheduled = opts; return { id: "task-async" }; }, cancelAll: () => {} };
  app.scheduleRecall({ state, need, mode: "active", reason: "stimulus" });
  assert.ok(scheduled, "a recall task must be scheduled");
  app.factApi.lastHealth.generation = "gen-b";
  await scheduled.onReady({
    facts: [], extraFacts: [oldFact],
    result: { route: "B", items: [], documents: [], errors: [], degraded: false },
    durationMs: 5
  });
  assert.equal(state.factApiGeneration, "gen-b");
  const remaining = view.candidates.get(need.id)?.facts ?? [];
  assert.equal(remaining.length, 0, "old-generation async candidates must not survive");
  const decisions = readFileSync(join(app.config.audit.dir, "decisions.jsonl"), "utf8")
    .trim().split("\n").map((line) => JSON.parse(line));
  const dropped = decisions.find((r) => r.kind === "fact_api_stale_candidates_dropped");
  assert.ok(dropped, "a dropped generation result must be logged");
  assert.equal(dropped.dropped, 1);
  assert.equal(dropped.generation, "gen-b");
});

test("a blocking tool need is synchronously recalled even when another need already has candidates", async () => {
  let syncCalls = 0;
  const captured = [];
  const router = {
    recall: async ({ sync }) => {
      if (sync) syncCalls++;
      return { route: "B", items: [], documents: [{ parsed: { facts: [] } }], errors: [], degraded: false };
    }
  };
  const app = new MemoryReflexApp({ get: () => null }, makeConfig(), {
    router,
    recall: { schedule: () => ({ taskId: "task-stub" }), cancelAll() {}, cancelSession() {} },
    decisionLogger: { write: (kind, fields) => captured.push({ kind, fields }) }
  });
  await app.onAgentCreated(agent, "startup");
  const user = msg("COM15 固件版本是多少？");
  await app.onPreStep({ agent, turn: 1, step: 1, messages: [user] }, { kind: "enter", messages: [user] });
  const state = app.store.get("session-test");
  const userNeed = [...state.needs.values()].find((n) => !n.blocking);
  assert.ok(userNeed, "the user question must create a non-blocking need");
  // The user need already has candidates; this must not suppress the blocking
  // tool need's own bounded sync recall.
  state.candidates.set(userNeed.id, {
    facts: [makeFact({ id: "Fuser", nativeId: "F901", statement: "COM15 固件版本是 v1.4。", answersGap: ["version"] })],
    expiresAtStep: null
  });
  await app.onToolResult(
    { agent, name: "pwsh", callId: "call-sync", arguments: "{}" },
    { isError: true, content: [{ type: "text", text: "[stderr]\nException: cannot open COM15: access denied" }] }
  );
  const blocking = [...state.needs.values()].find((n) => n.blocking);
  assert.ok(blocking, "the tool error must create a blocking recovery need");
  assert.equal(app.candidatesFor(app.view(state, "active"), blocking.id, 2).length, 0);
  await app.onPreStep({ agent, turn: 1, step: 2, messages: [] }, { kind: "enter", messages: [] });
  assert.equal(syncCalls, 1, "the blocking need must be answered synchronously despite the other need's candidates");
});

test("pre-step revokes a cross-project scope on an explicit user prohibition", async () => {
  const captured = [];
  const config = makeConfig({ scope: {
    project: "test-project", mode: "multi-project", allowCrossProject: true, projects: ["other"]
  } });
  const app = new MemoryReflexApp({ get: () => null }, config, {
    router: fakeRouter(),
    decisionLogger: { write: (kind, fields) => captured.push({ kind, fields }) }
  });
  await app.onAgentCreated(agent, "startup");
  const state = app.store.get(agent.id);
  const base = config.scope.scopeUri;
  const other = "viking://user/admin/memories/topics/other/";
  state.needs.set("need-revoke", makeNeed({
    id: "need-revoke", kind: "knowledge", blocking: false,
    question: "对比 OpenViking 与 other 项目的历史", entities: ["OpenViking", "other"],
    gap: { type: "parameter", description: "默认值", resolved: false },
    effectiveScopeUris: [base, other]
  }));
  const user = msg("不要再使用 other 项目的记忆，只回答 OpenViking 的默认值");
  await app.onPreStep({ agent, turn: 1, step: 1, messages: [user] }, { kind: "enter", messages: [user] });
  const changed = captured.find((row) => row.kind === "need_scope_changed" && row.fields.needId === "need-revoke");
  assert.ok(changed, "the revoked scope must be logged");
  assert.deepEqual(changed.fields.effective, [base]);
  assert.ok(changed.fields.denied.some((d) => d.project === "other" && d.reason === "task_revoked"));
});

test("pre-step narrows an open need's effective scope when the task no longer names the project", async () => {
  const captured = [];
  const config = makeConfig({ scope: {
    project: "test-project", mode: "multi-project", allowCrossProject: true, projects: ["other"]
  } });
  const app = new MemoryReflexApp({ get: () => null }, config, {
    router: fakeRouter(),
    decisionLogger: { write: (kind, fields) => captured.push({ kind, fields }) }
  });
  await app.onAgentCreated(agent, "startup");
  const state = app.store.get(agent.id);
  const base = config.scope.scopeUri;
  const other = "viking://user/admin/memories/topics/other/";
  const need = makeNeed({
    id: "need-scope", kind: "knowledge", blocking: false,
    question: "对比 OpenViking 与 other 项目的历史", entities: ["OpenViking", "other"],
    gap: { type: "parameter", description: "默认值", resolved: false },
    effectiveScopeUris: [base, other]
  });
  state.needs.set(need.id, need);
  const user = msg("OpenViking 的默认值是多少？");
  await app.onPreStep({ agent, turn: 1, step: 1, messages: [user] }, { kind: "enter", messages: [user] });
  const changed = captured.find((row) => row.kind === "need_scope_changed" && row.fields.needId === "need-scope");
  assert.ok(changed, "the narrowed scope must be logged");
  assert.deepEqual(changed.fields.previous, [base, other]);
  assert.deepEqual(changed.fields.effective, [base]);
});


test("a selected stale FactIndex row is dropped before injection", async () => {
  const scopeUri = "viking://user/topic-verify/memories/topics/ovtest/";
  const stale = makeFact({
    id: "F-index-stale", nativeId: "F001", origin: "fact-index",
    statement: "Ollama 服务端 timeout=900 秒。", entities: ["Ollama", "服务端"],
    answersGap: ["parameter"], sourceUri: scopeUri + "alpha.md", scopeUri
  });
  const fakeApi = {
    apiVersion: "v2",
    lastHealth: { generation: "gen-test", relationRevision: 1 },
    resolve: async () => ({ facts: [{ lifecycleStatus: "superseded", eligibilityStatus: "ineligible" }] })
  };
  const captured = [];
  const app = new MemoryReflexApp({ get: () => null }, makeConfig({
    scope: { project: "ovtest", scopeUri },
    retrieval: { route: "find", factApi: { enabled: false, apiVersion: "v2", resolveTopicSuccessors: false } }
  }), { router: fakeRouter(), factApi: fakeApi, decisionLogger: { write: (kind, fields) => captured.push({ kind, fields }) } });
  const session = { id: "session-qualify" };
  await app.onAgentCreated(session, "startup");
  const state = app.store.get(session.id);
  const need = makeNeed({
    id: "need-stale-index", kind: "knowledge", blocking: false,
    question: "Ollama 服务端的 timeout 是多少秒？", entities: ["Ollama", "服务端"],
    gap: { type: "parameter", description: "timeout 取值", resolved: false },
    scopeUri
  });
  state.needs.set(need.id, need);
  state.candidates.set(need.id, { facts: [stale], expiresAtStep: 9 });
  const d = await app.onPreStep({ agent: session, turn: 1, step: 1, messages: [] }, { kind: "enter", messages: [] });
  assert.equal(d.messages.length, 0, "a stale selected fact must not be injected");
  const qualified = captured.find((row) => row.kind === "selected_facts_qualified");
  assert.ok(qualified, "the pre-injection qualification must be logged");
  assert.equal(qualified.fields.dropped.length, 1);
  assert.equal(qualified.fields.dropped[0].factId, "F-index-stale");
});


test("dropping a stale selected fact retries selection with a current sibling", async () => {
  const scopeUri = "viking://user/topic-verify/memories/topics/ovtest/";
  const stale = makeFact({
    id: "F-index-stale", nativeId: "F001", origin: "fact-index",
    statement: "Ollama timeout=900 秒。", entities: ["Ollama"],
    answersGap: ["parameter"], sourceUri: scopeUri + "alpha.md", scopeUri
  });
  const current = makeFact({
    id: "F-index-current", nativeId: "F002", origin: "fact-index",
    statement: "Ollama 服务端 timeout=300 秒。", entities: ["Ollama", "服务端"],
    answersGap: ["parameter"], sourceUri: scopeUri + "beta.md", scopeUri
  });
  const fakeApi = {
    apiVersion: "v2",
    lastHealth: { generation: "gen-test", relationRevision: 1 },
    resolve: async (uri) => uri.endsWith("alpha.md")
      ? { facts: [{ lifecycleStatus: "superseded", eligibilityStatus: "ineligible" }] }
      : { facts: [{ lifecycleStatus: "current", eligibilityStatus: "eligible", ksc: {
        knowledgeKey: "kk:test:timeout", assertionId: "asrt-current", assertionRevision: "1",
        lifecycle: { status: "current", basis: "explicit_authoritative" }, supersession: { supersededBy: [], supersedes: [] }
      } }] }
  };
  const captured = [];
  const app = new MemoryReflexApp({ get: () => null }, makeConfig({
    scope: { project: "ovtest", scopeUri },
    retrieval: { route: "find", factApi: { enabled: false, apiVersion: "v2", resolveTopicSuccessors: false } }
  }), { factApi: fakeApi, decisionLogger: { write: (kind, fields) => captured.push({ kind, fields }) } });
  const session = { id: "session-qualify-retry" };
  await app.onAgentCreated(session, "startup");
  const state = app.store.get(session.id);
  const need = makeNeed({
    id: "need-stale-index-retry", kind: "knowledge", blocking: false,
    question: "Ollama timeout 是多少？", entities: ["Ollama"],
    gap: { type: "parameter", description: "timeout 取值", resolved: false }, scopeUri
  });
  state.needs.set(need.id, need);
  state.candidates.set(need.id, { facts: [stale, current], expiresAtStep: 9 });
  const d = await app.onPreStep({ agent: session, turn: 1, step: 1, messages: [] }, { kind: "enter", messages: [] });
  const retried = captured.find((row) => row.kind === "selection_retried");
  assert.ok(retried, "a stale selected fact must trigger one selection retry");
  assert.equal(retried.fields.dropped[0].factId, "F-index-stale");
  assert.equal(d.messages.length, 1, "the current sibling must be injected after the retry");
  assert.match(d.messages[0].content[0].text, /300/);
});

test("retry keeps another need's group when one selected fact is stale", async () => {
  const scopeUri = "viking://user/topic-verify/memories/topics/ovtest/";
  const stale = makeFact({
    id: "F-index-stale-two", nativeId: "F001", origin: "fact-index",
    statement: "Ollama timeout=900 秒。", entities: ["Ollama"],
    answersGap: ["parameter"], sourceUri: scopeUri + "alpha.md", scopeUri
  });
  const current = makeFact({
    id: "F-index-current-two", nativeId: "F002", origin: "fact-index",
    statement: "Ollama 服务端 timeout=300 秒。", entities: ["Ollama", "服务端"],
    answersGap: ["parameter"], sourceUri: scopeUri + "beta.md", scopeUri
  });
  const other = makeFact({
    id: "F-index-other-need", nativeId: "F003", origin: "fact-index",
    statement: "Ollama 的 max_concurrent 默认值是 2。", entities: ["Ollama"],
    answersGap: ["parameter"], sourceUri: scopeUri + "gamma.md", scopeUri
  });
  const currentKsc = (key, id) => ({ ksc: {
    knowledgeKey: key, assertionId: id, assertionRevision: "1",
    lifecycle: { status: "current", basis: "explicit_authoritative" },
    supersession: { supersededBy: [], supersedes: [] }
  } });
  const fakeApi = {
    apiVersion: "v2",
    lastHealth: { generation: "gen-test", relationRevision: 1 },
    resolve: async (uri) => uri.endsWith("alpha.md")
      ? { facts: [{ lifecycleStatus: "superseded", eligibilityStatus: "ineligible" }] }
      : { facts: [{
        lifecycleStatus: "current", eligibilityStatus: "eligible",
        ...currentKsc(uri.endsWith("beta.md") ? "kk:test:timeout" : "kk:test:concurrent", uri)
      }] }
  };
  const captured = [];
  const app = new MemoryReflexApp({ get: () => null }, makeConfig({
    scope: { project: "ovtest", scopeUri },
    retrieval: { route: "find", factApi: { enabled: false, apiVersion: "v2", resolveTopicSuccessors: false } }
  }), { factApi: fakeApi, decisionLogger: { write: (kind, fields) => captured.push({ kind, fields }) } });
  const session = { id: "session-qualify-retry-multi" };
  await app.onAgentCreated(session, "startup");
  const state = app.store.get(session.id);
  const timeoutNeed = makeNeed({
    id: "need-timeout", kind: "knowledge", blocking: false,
    question: "Ollama timeout 是多少？", entities: ["Ollama"],
    gap: { type: "parameter", description: "timeout 取值", resolved: false }, scopeUri
  });
  const concurrentNeed = makeNeed({
    id: "need-concurrent", kind: "knowledge", blocking: false,
    question: "Ollama 的 max_concurrent 默认值是多少？", entities: ["Ollama"],
    gap: { type: "parameter", description: "max_concurrent 取值", resolved: false }, scopeUri
  });
  state.needs.set(timeoutNeed.id, timeoutNeed);
  state.needs.set(concurrentNeed.id, concurrentNeed);
  state.candidates.set(timeoutNeed.id, { facts: [stale, current], expiresAtStep: 9 });
  state.candidates.set(concurrentNeed.id, { facts: [other], expiresAtStep: 9 });
  const d = await app.onPreStep({ agent: session, turn: 1, step: 1, messages: [] }, { kind: "enter", messages: [] });
  const first = captured.find((row) => row.kind === "selected_facts_qualified");
  assert.ok(first, "the first qualification must be logged");
  assert.equal(first.fields.dropped.length, 1, "only one selected group is stale");
  assert.equal(first.fields.remainingGroups, 1, "the other need's group must remain");
  const retried = captured.find((row) => row.kind === "selection_retried");
  assert.ok(retried, "the stale group must trigger one selection retry");
  assert.equal(retried.fields.remainingGroups, 2, "the retry must select both needs");
  assert.equal(d.messages.length, 1);
  const text = d.messages[0].content[0].text;
  assert.match(text, /300/);
  assert.match(text, /max_concurrent/);
  assert.doesNotMatch(text, /900/);
});

test("a second stale selection still abstains after the single retry", async () => {
  const scopeUri = "viking://user/topic-verify/memories/topics/ovtest/";
  const staleOne = makeFact({
    id: "F-index-stale-a", nativeId: "F001", origin: "fact-index",
    statement: "Ollama timeout=900 秒。", entities: ["Ollama"],
    answersGap: ["parameter"], sourceUri: scopeUri + "alpha.md", scopeUri
  });
  const staleTwo = makeFact({
    id: "F-index-stale-b", nativeId: "F002", origin: "fact-index",
    statement: "Ollama timeout=800 秒。", entities: ["Ollama"],
    answersGap: ["parameter"], sourceUri: scopeUri + "beta.md", scopeUri
  });
  const fakeApi = {
    apiVersion: "v2",
    lastHealth: { generation: "gen-test", relationRevision: 1 },
    resolve: async () => ({ facts: [{ lifecycleStatus: "superseded", eligibilityStatus: "ineligible" }] })
  };
  const captured = [];
  const app = new MemoryReflexApp({ get: () => null }, makeConfig({
    scope: { project: "ovtest", scopeUri },
    retrieval: { route: "find", factApi: { enabled: false, apiVersion: "v2", resolveTopicSuccessors: false } }
  }), { factApi: fakeApi, decisionLogger: { write: (kind, fields) => captured.push({ kind, fields }) } });
  const session = { id: "session-qualify-retry-twice" };
  await app.onAgentCreated(session, "startup");
  const state = app.store.get(session.id);
  const need = makeNeed({
    id: "need-stale-twice", kind: "knowledge", blocking: false,
    question: "Ollama timeout 是多少？", entities: ["Ollama"],
    gap: { type: "parameter", description: "timeout 取值", resolved: false }, scopeUri
  });
  state.needs.set(need.id, need);
  state.candidates.set(need.id, { facts: [staleOne, staleTwo], expiresAtStep: 9 });
  const d = await app.onPreStep({ agent: session, turn: 1, step: 1, messages: [] }, { kind: "enter", messages: [] });
  assert.equal(d.messages.length, 0, "both stale selections must abstain");
  const retried = captured.find((row) => row.kind === "selection_retried");
  assert.ok(retried, "the first stale selection must still trigger the single retry");
  assert.equal(retried.fields.remainingGroups, 0, "the second stale group must not be reported as remaining");
  assert.equal(captured.filter((row) => row.kind === "selection_retried").length, 1, "selection is retried at most once");
});


test("D0 keeps selection but withholds the injection message", async () => {
  const app = makeApp({ experiment: { arm: "D0", injectKnowledge: false } });
  await app.onAgentCreated(agent, "startup");
  const user = msg("必须用 COM15 烧录，固件版本是多少？");
  const d = await app.onPreStep({ agent, turn: 1, step: 1, messages: [user] }, { kind: "enter", messages: [user] });
  assert.equal(d.messages.length, 1);
  assert.equal(app.ledger.records.length, 0);
  assert.equal(app.budget.pendingTokens("session-test"), 0);
});

test("D2 injects the supplied oracle fact without automatic retrieval", async () => {
  const oracle = {
    id: "ORACLE-ROUTE-A",
    statement: "Project X Route-A threshold is 37.",
    sourceUri: "viking://user/joint/memories/topics/kuv/oracle/route-a.md",
    evidenceLevel: "verified",
    lifecycleStatus: "current"
  };
  const app = makeApp({ experiment: { arm: "D2", oracleFact: oracle } });
  await app.onAgentCreated(agent, "startup");
  const user = msg("Implement the Project X router.");
  const d = await app.onPreStep({ agent, turn: 1, step: 1, messages: [user] }, { kind: "enter", messages: [user] });
  assert.equal(d.messages.length, 2);
  assert.match(d.messages[1].content[0].text, /Route-A threshold is 37/);
  assert.match(d.messages[1].content[0].text, /ORACLE-ROUTE-A/);
  const d2 = await app.onPreStep({ agent, turn: 1, step: 2, messages: [] }, { kind: "enter", messages: [] });
  assert.equal(d2.messages.length, 0, "oracle injection happens once per session");
});
