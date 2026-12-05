import test from "node:test";
import assert from "node:assert/strict";
import { MemoryReflexApp } from "../../core/runtime/app.mjs";
import { makeConfig, makeFact } from "../helpers.mjs";

const agent = { id: "session-discovery" };
const user = (text, id = "u1") => ({ id, role: "user", source: { kind: "user" }, content: [{ type: "text", text }] });

const sleep = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));
async function settle(times = 12) {
  for (let i = 0; i < times; i += 1) {
    await new Promise((resolve) => setImmediate(resolve));
    await sleep(1);
  }
}

function factFor(name, overrides = {}) {
  return makeFact({
    statement: name + " 路由注册必须先等待 ACK 门控，否则出现 NO_ROUTE。",
    entities: [name, "ACK"],
    conditions: ["ACK 门控已确认"],
    sourceUri: "viking://user/admin/memories/topics/test-project/" + name.toLowerCase() + ".md",
    ...overrides
  });
}

function setup({ delayMs = 0, facts = null, overrides = {} } = {}) {
  const calls = [];
  const router = {
    calls,
    recall: async (req) => {
      calls.push({ ...req });
      if (delayMs) await sleep(delayMs);
      const selected = facts ? facts(req) : [factFor("DAO")];
      return {
        route: "B",
        items: selected.map((f) => ({ uri: f.sourceUri })),
        documents: [{ parsed: { facts: selected } }],
        errors: [],
        degraded: false
      };
    }
  };
  const app = new MemoryReflexApp({ get: () => null }, makeConfig({
    activationPool: { enabled: true },
    initialRecall: { enabled: false },
    potentialNeed: { enabled: true },
    ...overrides
  }), { router });
  return { app, calls };
}

test("a task-like turn with no admitted Need discovers one bounded candidate set without injecting", async () => {
  const { app, calls } = setup();
  await app.onAgentCreated(agent, "startup");
  const state = app.store.get(agent.id);
  const before = app.onPreStep({ agent, turn: 1, step: 1, messages: [user("现在开始实现 DAO 路由注册机制。")] }, { kind: "enter", messages: [user("现在开始实现 DAO 路由注册机制。")] });
  const d = await before;
  await settle();
  assert.equal(d.messages.length, 1, "discovery is not an injection path");
  const discoveryCalls = calls.filter((c) => c.reason === "activation_discovery" || String(c.query ?? "").includes("当前任务语义发生变化"));
  assert.equal(discoveryCalls.length, 1, "one bounded speculative recall per task fingerprint");
  assert.ok(state.discovery.prepared >= 1, "the pool received the candidate");
  assert.equal(state.activationPool.stats().size, 1);
  assert.deepEqual(state.activationPool.stats().sourceClasses, { "agent-derived": 1 });
  assert.equal(state.sessionKnowledge.isKnown(factFor("DAO")), false, "pool entry is not SessionKnown");
  assert.equal(state.injections.size, 0);
});

test("a tool observation with a new object triggers discovery without waiting for a user question", async () => {
  const { app, calls } = setup({ facts: () => [factFor("DAO", { entities: ["DAO", "ROUTE_TABLE", "ACK"] })] });
  await app.onAgentCreated(agent, "startup");
  const text = "现在开始实现 DAO 路由注册机制。";
  await app.onPreStep({ agent, turn: 1, step: 1, messages: [user(text)] }, { kind: "enter", messages: [user(text)] });
  await settle();
  const before = calls.filter((c) => c.reason === "activation_discovery" || String(c.query ?? "").includes("当前工具观察")).length;
  await app.onToolResult(
    { agent, name: "pwsh", callId: "c1", arguments: "{}" },
    { isError: true, content: [{ type: "text", text: "NO_ROUTE: DAO registration failed for ROUTE_TABLE at DAO gate." }] }
  );
  await settle();
  const after = calls.filter((c) => c.reason === "activation_discovery" || String(c.query ?? "").includes("当前工具观察")).length;
  assert.ok(after > before, "the new error object scheduled its own discovery");
  assert.ok(app.store.get(agent.id).discovery.prepared >= 1);
});

test("a repeated task fingerprint does not spend a second prefetch in the same turn", async () => {
  const { app, calls } = setup();
  await app.onAgentCreated(agent, "startup");
  const text = "现在开始实现 DAO 路由注册机制。";
  await app.onPreStep({ agent, turn: 1, step: 1, messages: [user(text)] }, { kind: "enter", messages: [user(text)] });
  await settle();
  await app.onPreStep({ agent, turn: 1, step: 2, messages: [] }, { kind: "enter", messages: [user(text)] });
  await settle();
  assert.equal(calls.filter((c) => c.reason === "activation_discovery" || String(c.query ?? "").includes("当前任务语义发生变化")).length, 1);
  assert.ok(app.store.get(agent.id).discovery.skipped >= 1 || app.store.get(agent.id).discovery.prepared >= 1);
});

test("a late discovery result is discarded after the task boundary changes", async () => {
  const facts = {
    "现在开始实现 DAO": [factFor("DAO")],
    "现在开始实现 LED": [factFor("LED")]
  };
  const { app, calls } = setup({
    delayMs: 40,
    facts: (req) => {
      const hit = Object.entries(facts).find(([prefix]) => String(req.query ?? "").includes(prefix));
      return hit ? hit[1] : [factFor("DAO")];
    }
  });
  await app.onAgentCreated(agent, "startup");
  const a = "现在开始实现 DAO 路由注册机制。";
  const b = "现在开始实现 LED 闪烁机制。";
  await app.onPreStep({ agent, turn: 1, step: 1, messages: [user(a)] }, { kind: "enter", messages: [user(a)] });
  await app.onPreStep({ agent, turn: 2, step: 1, messages: [user(b, "u2")] }, { kind: "enter", messages: [user(b, "u2")] });
  await settle(30);
  const state = app.store.get(agent.id);
  assert.ok(state.discovery.stale >= 1, "the old task's result is marked stale");
  const statements = [...state.activationPool.entries.values()].map((e) => e.fact.statement);
  assert.ok(statements.every((s) => s.includes("LED")), "the stale DAO candidate did not merge into the new task pool");
});

test("shadow mode activates an isolated pool and never touches the primary ledger", async () => {
  const { app } = setup({ overrides: { mode: "shadow", activationPool: { enabled: true, discovery: { enabled: false } } } });
  await app.onAgentCreated(agent, "startup");
  const state = app.store.get(agent.id);
  app.noteActivation({ state, facts: [factFor("DAO")], mode: "shadow", lane: "task", source: "test-seed" });
  assert.equal(state.activationPool.stats().size, 0, "primary pool stays empty in shadow");
  assert.equal(state.shadowActivationPool.stats().size, 1, "shadow pool receives the candidate");
  assert.equal(state.injections.size, 0);
  assert.equal(state.shadowInjections.size, 0);
});

test("discovery disabled performs no speculative backend call", async () => {
  const { app, calls } = setup({ overrides: { activationPool: { enabled: true, discovery: { enabled: false } } } });
  await app.onAgentCreated(agent, "startup");
  const text = "现在开始实现 DAO 路由注册机制。";
  await app.onPreStep({ agent, turn: 1, step: 1, messages: [user(text)] }, { kind: "enter", messages: [user(text)] });
  await settle();
  assert.equal(calls.length, 0);
  assert.equal(app.store.get(agent.id).activationPool.stats().size, 0);
});

test("a task switch clears the previous task's pool and bumps the generation", async () => {
  const { app } = setup({ overrides: { activationPool: { enabled: true, discovery: { enabled: false } } } });
  await app.onAgentCreated(agent, "startup");
  const state = app.store.get(agent.id);
  state.activationPool.upsert(factFor("DAO"), { task: 0.9, entity: 0.9 }, { step: 0, lane: "task", source: "test-seed" });
  const generation = state.activationPool.generation;
  const a = "现在开始实现 DAO 路由注册机制。";
  await app.onPreStep({ agent, turn: 1, step: 1, messages: [user(a)] }, { kind: "enter", messages: [user(a)] });
  assert.equal(state.activationPool.stats().size, 1, "same task keeps its pool");
  const b = "现在开始实现 LED 闪烁机制。";
  await app.onPreStep({ agent, turn: 2, step: 1, messages: [user(b, "u2")] }, { kind: "enter", messages: [user(b, "u2")] });
  assert.equal(state.activationPool.stats().size, 0, "the old task cache is cleared");
  assert.ok(state.activationPool.generation > generation);
});
