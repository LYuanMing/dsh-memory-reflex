import test from "node:test";
import assert from "node:assert/strict";
import { MemoryReflexApp } from "../../core/runtime/app.mjs";
import { derivePotentialNeeds } from "../../core/need/bidirectional.mjs";
import { makeConfig, makeFact } from "../helpers.mjs";

const agent = { id: "session-potential" };
const user = (text, id = "u1") => ({ id, role: "user", source: { kind: "user" }, content: [{ type: "text", text }] });
const sleep = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));
async function settle(times = 12) {
  for (let i = 0; i < times; i += 1) {
    await new Promise((resolve) => setImmediate(resolve));
    await sleep(1);
  }
}

function factFor(overrides = {}) {
  return makeFact({
    statement: "DAO 路由注册必须先等待 ACK 门控，否则出现 NO_ROUTE。",
    entities: ["DAO", "ACK"],
    conditions: ["ACK 门控已确认"],
    sourceUri: "viking://user/admin/memories/topics/test-project/potential.md",
    ...overrides
  });
}

function setup({ fact = factFor(), overrides = {} } = {}) {
  const calls = [];
  const router = {
    calls,
    recall: async (req) => {
      calls.push({ ...req });
      return { route: "B", items: [{ uri: fact.sourceUri }], documents: [{ parsed: { facts: [fact] } }], errors: [], degraded: false };
    }
  };
  const app = new MemoryReflexApp({ get: () => null }, makeConfig({
    activationPool: { enabled: true },
    initialRecall: { enabled: false },
    potentialNeed: { enabled: true },
    ...overrides
  }), { router });
  return { app, fact, calls };
}

async function discoverThenSecondStep(app, text = "现在开始实现 DAO 路由注册机制。") {
  await app.onAgentCreated(agent, "startup");
  const first = user(text);
  const d1 = await app.onPreStep({ agent, turn: 1, step: 1, messages: [first] }, { kind: "enter", messages: [first] });
  await settle();
  const d2 = await app.onPreStep({ agent, turn: 1, step: 2, messages: [] }, { kind: "enter", messages: [first] });
  return { d1, d2, state: app.store.get(agent.id) };
}

test("activated knowledge with a missing condition becomes a proposal only, never an injection", async () => {
  const { app, fact } = setup();
  const { d1, d2, state } = await discoverThenSecondStep(app);
  assert.equal(d1.messages.length, 1);
  assert.equal(d2.messages.length, 1, "proposal has no injection authority");
  assert.equal(state.injections.size, 0);
  assert.equal([...state.needs.values()].filter((n) => n.ruleId === "P-KNOWLEDGE").length, 0, "a potential need is not admitted");
  const proposals = [...state.potentialNeeds.values()];
  assert.equal(proposals.length, 1);
  assert.equal(proposals[0].status, "proposal");
  assert.equal(proposals[0].authority, "proposal_only");
  assert.equal(proposals[0].reason, "condition_gap");
  assert.equal(proposals[0].provenance.sourceUri, fact.sourceUri);
  assert.equal(proposals[0].provenance.factKey.includes("potential.md"), true);
  assert.ok(proposals[0].impact && proposals[0].uncertainty && proposals[0].risk);
  assert.ok(proposals[0].question.includes("ACK 门控已确认"));
});

test("a condition already present in the task text is not proposed again", async () => {
  const { app } = setup();
  const { d2, state } = await discoverThenSecondStep(app, "现在开始实现 DAO 路由注册，ACK 门控已确认。");
  assert.equal(d2.messages.length, 1);
  assert.equal(state.potentialNeeds.size, 0);
});

test("a historical exception is surfaced even when no condition field exists", async () => {
  const fact = factFor({ conditions: [], exceptions: ["无 ACK 时不得注册路由"] });
  const { app } = setup({ fact });
  const { state } = await discoverThenSecondStep(app);
  const proposals = [...state.potentialNeeds.values()];
  assert.equal(proposals.length, 1);
  assert.equal(proposals[0].reason, "exception_gap");
  assert.ok(proposals[0].question.includes("无 ACK 时不得注册路由"));
});

test("a neutral fact with no gap and no conflict yields no proposal", async () => {
  const fact = factFor({
    statement: "DAO 路由注册使用 ROUTE_TABLE 表。",
    conditions: [], exceptions: [], dependsOn: []
  });
  const { app } = setup({ fact });
  const { state } = await discoverThenSecondStep(app);
  assert.equal(state.potentialNeeds.size, 0);
});

test("the same activated fact is proposed once, not on every later step", async () => {
  const { app } = setup();
  const { state } = await discoverThenSecondStep(app);
  const first = [...state.potentialNeeds.values()][0];
  await app.onPreStep({ agent, turn: 1, step: 3, messages: [] }, { kind: "enter", messages: [user("现在开始实现 DAO 路由注册机制。", "u1")] });
  assert.equal(state.potentialNeeds.size, 1);
  assert.equal([...state.potentialNeeds.values()][0].id, first.id);
});

test("potential proposals are capped per turn", async () => {
  const a = factFor({ id: "F001", statement: "DAO 注册需要 ACK 门控。", conditions: ["ACK 门控已确认"] });
  const b = factFor({ id: "F002", statement: "DAO 表需要 ROUTE_TABLE 初始化。", conditions: ["ROUTE_TABLE 已初始化"], sourceUri: "viking://user/admin/memories/topics/test-project/b.md" });
  const router = {
    recall: async () => ({ route: "B", items: [], documents: [{ parsed: { facts: [a, b] } }], errors: [], degraded: false })
  };
  const app = new MemoryReflexApp({ get: () => null }, makeConfig({
    activationPool: { enabled: true }, initialRecall: { enabled: false },
    potentialNeed: { enabled: true, maxPerTurn: 1 }
  }), { router });
  await app.onAgentCreated(agent, "startup");
  const text = "现在开始实现 DAO 路由注册机制。";
  await app.onPreStep({ agent, turn: 1, step: 1, messages: [user(text)] }, { kind: "enter", messages: [user(text)] });
  await settle();
  const state = app.store.get(agent.id);
  await app.onPreStep({ agent, turn: 1, step: 2, messages: [] }, { kind: "enter", messages: [user(text)] });
  assert.equal(state.potentialThisTurn, 1);
  assert.equal(state.potentialNeeds.size, 1);
});

test("direct derivation refuses a proposal without a task/decision binding or a concrete gap", () => {
  const fact = factFor();
  const base = { facts: [{ fact, activation: 0.9, key: "k" }], openNeeds: [], config: { enabled: true, minActivation: 0.05, minRelevance: 0.25, requireDecisionBinding: true, maxPerTurn: 2 }, max: 2, idFactory: (p) => p + "-x", step: 1 };
  assert.deepEqual(derivePotentialNeeds(base), [], "no decision binding");
  assert.deepEqual(derivePotentialNeeds({
    ...base,
    decisionFrame: { objective: "实现 DAO 路由", decisionKey: "d1", entities: [{ value: "DAO" }] },
    facts: [{ fact: factFor({ conditions: [], exceptions: [], dependsOn: [], statement: "DAO 路由表有 12 行。" }), activation: 0.9, key: "k" }]
  }), [], "relevant but no gap");
  assert.deepEqual(derivePotentialNeeds({
    ...base,
    decisionFrame: { objective: "实现 DAO 路由", decisionKey: "d1", entities: [{ value: "DAO" }] },
    openNeeds: [{ question: "DAO 路由注册必须先等待 ACK 门控，否则出现 NO_ROUTE。" }]
  }), [], "an open Need already covers the fact");
});
