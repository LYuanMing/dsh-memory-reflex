import test from "node:test";
import assert from "node:assert/strict";
import { MemoryReflexApp } from "../../core/runtime/app.mjs";
import { makeConfig, makeFact } from "../helpers.mjs";

const agent = { id: "session-test" };
const msg = (text) => ({ id: "m-" + Math.random(), role: "user", source: { kind: "user" }, content: [{ type: "text", text }] });
const err = (text) => ({ isError: true, content: [{ type: "text", text }] });
const ok = (text) => ({ isError: false, content: [{ type: "text", text }] });

function makeApp(overrides = {}, deps = {}) {
  const captured = [];
  const app = new MemoryReflexApp({ get: () => null }, makeConfig(overrides), {
    decisionLogger: { write: (kind, fields) => captured.push({ kind, fields }) },
    ...deps
  });
  return { app, captured };
}

const TYPEERROR = "Error: code run failed (exception): TypeError: Cannot read properties of undefined (reading 'map')\n    at eval (eval at evaluate)";

test("A. an ordinary command error is an execution observation, not a blocking memory Need", async () => {
  const { app, captured } = makeApp();
  await app.onAgentCreated(agent, "startup");
  const state = app.store.get(agent.id);
  await app.onToolResult({ agent, name: "run_code", callId: "c1", arguments: "{}" }, err(TYPEERROR));
  assert.equal([...state.needs.values()].filter((n) => n.blocking).length, 0, "no blocking Need from a code bug");
  assert.equal(state.executionObservations.length, 1);
  assert.equal(state.executionObservations[0].failureClass, "unknown");
  assert.equal(state.executionObservations[0].reason, "no_memory_basis");
  const observation = captured.find((row) => row.kind === "execution_observation");
  assert.ok(observation, "the observation is recorded for the panel");
  assert.match(observation.fields.panelNote, /没有充分依据/);
  state.step = 2;
  await app.onToolResult({ agent, name: "run_code", callId: "c2", arguments: "{}" }, ok("fixed"));
  assert.equal(state.executionObservations[0].resolvedAtStep, 2, "a successful retry resolves the observation");
});

test("B. a repeated ordinary error is only one non-blocking memory opportunity", async () => {
  const { app } = makeApp();
  await app.onAgentCreated(agent, "startup");
  const state = app.store.get(agent.id);
  await app.onToolResult({ agent, name: "run_code", callId: "c1", arguments: "{}" }, err(TYPEERROR));
  state.step = 2;
  await app.onToolResult({ agent, name: "run_code", callId: "c2", arguments: "{}" }, err(TYPEERROR));
  const needs = [...state.needs.values()];
  assert.equal(needs.filter((n) => n.blocking).length, 0);
  assert.equal(needs.length, 1, "the duplicate signature does not create a second Need");
  assert.equal(needs[0].ruleId, "R17");
  assert.equal(needs[0].origin, "memory_opportunity");
  assert.equal(needs[0].blocking, false);
});

test("C. a project-specific device failure creates a blocking recovery Need", async () => {
  const { app } = makeApp();
  await app.onAgentCreated(agent, "startup");
  const state = app.store.get(agent.id);
  await app.onToolResult({ agent, name: "pwsh", callId: "c1", arguments: "{}" }, err("Exception: cannot open COM15: access denied"));
  const need = [...state.needs.values()].find((n) => n.ruleId === "R3");
  assert.ok(need, "a device access failure is positive evidence");
  assert.equal(need.blocking, true);
  assert.equal(need.origin, "execution_problem");
  assert.equal(need.memoryBasis.kind, "domain_failure");
  assert.equal(need.memoryBasis.blockingEvidence, true);
});

test("D. a successful retry closes the recovery Need with a real reason", async () => {
  const { app } = makeApp();
  await app.onAgentCreated(agent, "startup");
  const state = app.store.get(agent.id);
  const args = JSON.stringify({ command: "burn COM15" });
  await app.onToolResult({ agent, name: "pwsh", callId: "c1", arguments: args }, err("Exception: cannot open COM15: access denied"));
  const need = [...state.needs.values()].find((n) => n.ruleId === "R3");
  state.step = 2;
  await app.onToolResult({ agent, name: "pwsh", callId: "c2", arguments: args }, ok("flashed"));
  assert.equal(need.status, "satisfied");
  assert.equal(need.closedBy, "resolved_by_retry");
  assert.equal(need.resolution, "resolved");
  assert.equal(need.resolvedBy, "pwsh");
  assert.ok(need.events.some((e) => e.status === "satisfied" && e.reason === "resolved_by_retry"));
});

test("D2. an unrelated successful call of the same tool does not close the Need", async () => {
  const { app } = makeApp();
  await app.onAgentCreated(agent, "startup");
  const state = app.store.get(agent.id);
  await app.onToolResult({ agent, name: "pwsh", callId: "c1", arguments: JSON.stringify({ command: "burn COM15" }) }, err("Exception: cannot open COM15: access denied"));
  const need = [...state.needs.values()].find((n) => n.ruleId === "R3");
  state.step = 2;
  await app.onToolResult({ agent, name: "pwsh", callId: "c2", arguments: JSON.stringify({ command: "Get-ChildItem C:\\Windows" }) }, ok("directory listing"));
  assert.equal(need.status, "open", "a different operation must not close the recovery Need");
  assert.equal(need.closedBy, null);
});

test("D3. memory opportunities do not consume blocking/task Need capacity", async () => {
  const { app } = makeApp();
  await app.onAgentCreated(agent, "startup");
  const state = app.store.get(agent.id);
  for (let i = 0; i < 4; i++) {
    state.step = i + 1;
    await app.onToolResult({ agent, name: "run_code", callId: "o" + i, arguments: "{}" }, err(TYPEERROR + " variant " + i));
  }
  state.step = 6;
  await app.onToolResult({ agent, name: "pwsh", callId: "c9", arguments: JSON.stringify({ command: "burn COM15" }) }, err("Exception: cannot open COM15: access denied"));
  const recovery = [...state.needs.values()].find((n) => n.ruleId === "R3");
  assert.ok(recovery, "a blocking recovery is still admitted with four opportunities open");
  assert.equal(recovery.blocking, true);
});

test("E. a capability task is not reduced to a definition and does not glue the prompt", async () => {
  const { app } = makeApp({ scope: { project: "test-project" } });
  await app.onAgentCreated(agent, "startup");
  const prompt = "结合项目已有的射频驱动、定时器机制和实验记录，判断 Hi2821 是否能够支持 TSCH 所需的精准定时收发，并明确已确认能力、限制和未知项。";
  await app.onPreStep({ agent, turn: 1, step: 1, messages: [msg(prompt)] }, { kind: "enter", messages: [msg(prompt)] });
  const state = app.store.get(agent.id);
  const need = [...state.needs.values()].find((n) => n.ruleId === "R1" || n.structure?.askKind);
  assert.ok(need, "the task still forms a Need");
  assert.equal(need.gap.type, "condition", "capability asks for conditions/limits, not a definition");
  assert.equal(need.structure.askKind, "capability");
  assert.ok(need.question.length <= 140, "the question is the decision object, not the whole prompt");
  assert.match(need.question, /TSCH/);
  assert.doesNotMatch(need.question, /结合项目已有的射频驱动/);
});

test("F. a pool counter-example becomes an opportunity, never an injection", async () => {
  const { app, captured } = makeApp({ reflex2: { enabled: true } });
  await app.onAgentCreated(agent, "startup");
  const state = app.store.get(agent.id);
  state.rollingPool.add(makeFact({
    id: "F-counter-1", nativeId: "F900",
    statement: "反例：在该硬件上 TSCH 的固定 40.8 ms 栅格无法满足绝对时刻发射。",
    tags: ["反例"], answersGap: ["counterexample"], lifecycleStatus: "current",
    scopeUri: state.rollingPool ? "viking://user/admin/memories/topics/test-project/" : ""
  }), { origin: "recall", relevance: 0.6, step: 1 });
  const text = "记录：当前调查 TSCH 定时边界。";
  await app.onPreStep({ agent, turn: 1, step: 1, messages: [msg(text)] }, { kind: "enter", messages: [msg(text)] });
  assert.ok(state.opportunities.some((row) => row.reason === "counterexample_or_limit"), "the counter-example is discovered");
  assert.equal([...state.needs.values()].filter((n) => n.structure?.askKind === "capability").length, 0);
  assert.ok(captured.some((row) => row.kind === "candidate_opportunity"));
});

test("G. a related candidate with no incremental value is not injected", async () => {
  const statement = "固件 v1.4 需要串口 COM15。";
  const fact = makeFact({ statement, entities: ["COM15"] });
  const router = { recall: async () => ({ route: "B", items: [{ uri: fact.sourceUri }], documents: [{ parsed: { facts: [fact] } }], errors: [], degraded: false }) };
  const { app } = makeApp({}, { router });
  await app.onAgentCreated(agent, "startup");
  const user = msg("必须用 COM15 烧录。固件 v1.4 需要串口 COM15。");
  const decision = await app.onPreStep({ agent, turn: 1, step: 1, messages: [user] }, { kind: "enter", messages: [user] });
  assert.equal(decision.messages.length, 1, "a fact already fully visible is not injected again");
});

test("H. ordinary tool steps do not repeat recall and the pool ingests a bounded batch", async () => {
  let recalls = 0;
  const router = { recall: async () => { recalls++; return { route: "B", items: [], documents: [{ parsed: { facts: [] } }], errors: [], degraded: false }; } };
  const { app } = makeApp({ reflex2: { enabled: true } }, { router });
  await app.onAgentCreated(agent, "startup");
  const state = app.store.get(agent.id);
  const exec = { agent, name: "read", callId: "c1", arguments: "{}" };
  await app.onPostExecute(exec, ok("done"));
  const afterFirst = recalls;
  await app.onPostExecute({ ...exec, callId: "c2" }, ok("done"));
  assert.equal(recalls, afterFirst, "no new evidence means no repeated recall");
  const facts = Array.from({ length: 40 }, (_, i) => makeFact({ id: "F-batch-" + i, nativeId: "F" + (700 + i), statement: "批量候选 " + i + " 与 TSCH 定时相关", answersGap: ["definition"], scopeUri: "viking://user/admin/memories/topics/test-project/" }));
  const added = app.ingestRollingCandidates(state, facts, { origin: "recall", needId: null, step: 1, epoch: 0, source: "test" });
  assert.equal(added, 8, "only the bounded head enters the pool");
  assert.equal(state.rollingPool.stats().changes.added, 8);
  assert.ok(state.rollingPool.snapshotEvents(8).some((e) => e.action === "entered"));
  const addedAgain = app.ingestRollingCandidates(state, facts, { origin: "recall", needId: null, step: 2, epoch: 0, source: "test" });
  assert.equal(addedAgain, 8);
  assert.equal(state.rollingPool.stats().changes.merged, 0, "re-observing the same facts is not merge churn");
});

test("I. active recall returns facts and satisfies the query without creating a Need", async () => {
  const fact = makeFact({ id: "F-active-1", nativeId: "F901", statement: "项目决定：TSCH 定时必须跟随 ES 绝对时刻。", answersGap: ["condition"] });
  const router = { recall: async () => ({ route: "B", items: [{ uri: fact.sourceUri }], documents: [{ parsed: { facts: [fact] } }], errors: [], degraded: false }) };
  const { app } = makeApp({ reflex2: { enabled: true } }, { router });
  await app.onAgentCreated(agent, "startup");
  const state = app.store.get(agent.id);
  const result = await app.activeRecall(state, { query: "TSCH 定时 历史决定", limit: 4, turn: 1 });
  assert.equal(result.status, "ok");
  assert.equal(result.facts.length, 1);
  assert.equal(state.needs.size, 0, "active recall is not a Need");
  assert.equal(state.activeRecall.size, 1);
  assert.ok(state.rollingPool.get(fact), "the result enters the shared pool");
});

test("J. active recall and automatic injection share context coverage", async () => {
  const fact = makeFact({ id: "F-active-2", nativeId: "F902", statement: "固件 v1.4 需要串口 COM15。", entities: ["COM15"], answersGap: ["version", "parameter"] });
  const router = { recall: async () => ({ route: "B", items: [{ uri: fact.sourceUri }], documents: [{ parsed: { facts: [fact] } }], errors: [], degraded: false }) };
  const { app } = makeApp({ reflex2: { enabled: true } }, { router });
  await app.onAgentCreated(agent, "startup");
  const state = app.store.get(agent.id);
  const recall = await app.activeRecall(state, { query: "COM15 固件版本", limit: 4, turn: 1 });
  assert.equal(recall.status, "ok");
  const user = msg("COM15 固件版本是多少？");
  // The tool result is part of the next actual request; only then is the fact
  // covered. A bare return value must not suppress automatic delivery.
  const tool = { role: "tool", content: JSON.stringify(recall.facts) };
  const decision = await app.onPreStep({ agent, turn: 1, step: 1, messages: [user, tool] }, { kind: "enter", messages: [user, tool] });
  assert.equal(decision.messages.length, 2, "input messages only; no extra injection after the fact entered the request");
  assert.equal([...state.activeRecall.values()][0].status, "delivered");
});

test("J2. a returned but not-yet-visible recall does not claim coverage", async () => {
  const fact = makeFact({ id: "F-active-3", nativeId: "F903", statement: "固件 v1.4 需要串口 COM15。", entities: ["COM15"], answersGap: ["version", "parameter"] });
  const router = { recall: async () => ({ route: "B", items: [{ uri: fact.sourceUri }], documents: [{ parsed: { facts: [fact] } }], errors: [], degraded: false }) };
  const { app } = makeApp({ reflex2: { enabled: true } }, { router });
  await app.onAgentCreated(agent, "startup");
  const state = app.store.get(agent.id);
  await app.activeRecall(state, { query: "COM15 固件版本", limit: 4, turn: 1 });
  const user = msg("COM15 固件版本是多少？");
  await app.onPreStep({ agent, turn: 1, step: 1, messages: [user] }, { kind: "enter", messages: [user] });
  assert.equal([...state.activeRecall.values()][0].status, "pending", "no visibility means no coverage");
});

test("J3. compaction drops coverage and a later recall can recover the fact", async () => {
  const fact = makeFact({ id: "F-active-4", nativeId: "F904", statement: "固件 v1.4 需要串口 COM15。", entities: ["COM15"], answersGap: ["version", "parameter"] });
  const router = { recall: async () => ({ route: "B", items: [{ uri: fact.sourceUri }], documents: [{ parsed: { facts: [fact] } }], errors: [], degraded: false }) };
  const { app } = makeApp({ reflex2: { enabled: true } }, { router });
  await app.onAgentCreated(agent, "startup");
  const state = app.store.get(agent.id);
  const first = await app.activeRecall(state, { query: "COM15 固件版本", limit: 4, turn: 1 });
  assert.equal(first.status, "ok");
  // Compaction clears the visibility ledger; the knowledge is no longer covered.
  state.activeRecall.clear();
  const second = await app.activeRecall(state, { query: "COM15 固件版本", limit: 4, turn: 2 });
  assert.equal(second.status, "ok", "a later query can recover the fact after compaction");
  assert.equal(second.facts.length, 1);
});

test("K. shadow mode never injects and still records the decision", async () => {
  const fact = makeFact({ id: "F-shadow-1", statement: "固件 v1.4 需要串口 COM15。" });
  const router = { recall: async () => ({ route: "B", items: [], documents: [{ parsed: { facts: [fact] } }], errors: [], degraded: false }) };
  const captured = [];
  const app = new MemoryReflexApp({ get: () => null }, makeConfig({ mode: "shadow", runtimeInjection: { enabled: true, defaultEnabled: false } }), {
    router,
    decisionLogger: { write: (kind, fields) => captured.push({ kind, fields }) }
  });
  await app.onAgentCreated(agent, "startup");
  const user = msg("COM15 固件版本是多少？");
  const decision = await app.onPreStep({ agent, turn: 1, step: 1, messages: [user] }, { kind: "enter", messages: [user] });
  assert.equal(decision.messages.length, 1, "shadow never injects");
  const off = captured.filter((row) => row.kind === "runtime_injection_decision").at(-1);
  assert.equal(off.fields.decision, "off");
  assert.equal(app.runtimeStatus(agent.id).canInject, false);
});

test("active recall failures do not create a Need or a recovery loop", async () => {
  const router = { recall: async () => { throw new Error("backend down"); } };
  const { app } = makeApp({ reflex2: { enabled: true } }, { router });
  await app.onAgentCreated(agent, "startup");
  const state = app.store.get(agent.id);
  const result = await app.activeRecall(state, { query: "anything", limit: 2, turn: 1 });
  assert.equal(result.status, "backend_unavailable");
  assert.equal(state.needs.size, 0);
  const toolResult = await app.activeRecallTool({ query: "anything" }, { agent: { session: { id: agent.id } } });
  assert.equal(toolResult.status, "backend_unavailable");
  assert.equal(state.needs.size, 0);
});

test("E2. a capability task is decomposed into sub-propositions with explicit entities", async () => {
  const { app } = makeApp();
  await app.onAgentCreated(agent, "startup");
  const state = app.store.get(agent.id);
  const user = msg("结合项目已有的射频驱动和实验记录，判断 HI2821 是否能够支持 TSCH 所需的精准定时收发。");
  await app.onPreStep({ agent, turn: 1, step: 1, messages: [user] }, { kind: "enter", messages: [user] });
  const needs = [...state.needs.values()];
  const parent = needs.find((n) => n.ruleId === "R1" && n.structure?.compound);
  const subs = needs.filter((n) => n.ruleId === "R1-sub");
  assert.ok(parent, "the task judgement has a compound parent");
  assert.equal(subs.length, 3, "limits, parameters and counter-evidence");
  assert.deepEqual(subs.map((n) => n.structure.subRole).sort(), ["counter", "limits", "parameters"]);
  assert.ok(subs.every((n) => n.structure.focus === "HI2821"), "explicit entity, not a pronoun");
  assert.ok(subs.every((n) => !/^它/.test(n.question) && !/它/.test(n.question)), "no unbound pronoun in sub-questions");
  assert.ok(parent.structure.subNeedIds.length === 3);
  assert.equal(parent.structure.compound, true);
});

test("F2. a decision-relevant candidate enters formal evaluation as proposalOnly", async () => {
  const { app } = makeApp({ reflex2: { enabled: true } });
  await app.onAgentCreated(agent, "startup");
  const state = app.store.get(agent.id);
  const fact = makeFact({ id: "F-opp-1", nativeId: "F901", statement: "E2 结论已撤回：该路径不能证明应用可以指定精确发射时刻。", entities: ["E2"], answersGap: ["counterexample"] });
  state.rollingPool.add(fact, { origin: "recall", needId: null, relevance: 0.9, step: 1, enforce: false });
  app.observeCandidateOpportunities(state, [], 1);
  assert.ok((state.opportunities ?? []).length >= 1, "the candidate is recorded as an opportunity");
  const added = app.admitCandidateOpportunities(state, [], 1);
  assert.equal(added, 1, "the opportunity is admitted to formal evaluation");
  const need = [...state.needs.values()].find((n) => n.ruleId === "P4-OPP");
  assert.ok(need, "a formal potential Need exists");
  assert.equal(need.origin, "memory_opportunity");
  assert.equal(need.structure.proposalOnly, true);
  assert.equal(need.blocking, false);
  assert.ok(state.candidates.get(need.id)?.facts?.length === 1, "the candidate is attached to the Need");
});

test("G. all restored Needs are released; a new process re-establishes current gaps", async () => {
  const { app } = makeApp();
  await app.onAgentCreated(agent, "startup");
  const state = app.store.get(agent.id);
  state.needs.set("n-local", { id: "n-local", kind: "recovery", layer: "local", status: "open", gap: { type: "failure_cause" }, question: "q", entities: ["COM15"], structure: { focus: "COM15" }, createdAtStep: 41, events: [] });
  state.needs.set("n-task", { id: "n-task", kind: "knowledge", layer: "task", status: "open", gap: { type: "definition" }, question: "q2", entities: ["HI2821"], structure: { focus: "HI2821" }, createdAtStep: 41, events: [] });
  const expired = app.reconcileRestoredNeeds(state);
  assert.equal(expired, 2);
  assert.equal(state.needs.get("n-local").status, "expired");
  assert.equal(state.needs.get("n-local").closedBy, "restored_stale");
  assert.equal(state.needs.get("n-task").status, "expired");
  assert.equal(state.needs.get("n-task").closedBy, "restored_stale");
});
