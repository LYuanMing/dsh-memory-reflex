import test from "node:test";
import assert from "node:assert/strict";
import { MemoryReflexApp } from "../../core/runtime/app.mjs";
import { makeConfig, makeFact } from "../helpers.mjs";

const agent = { id: "session-initial" };
const msg = (text, id = "m-user") => ({ id, role: "user", source: { kind: "user" }, content: [{ type: "text", text }] });
const ollama = () => makeFact({
  statement: "Ollama 服务端 timeout=300 秒。",
  entities: ["Ollama", "timeout"], answersGap: ["parameter"],
  sourceUri: "viking://user/admin/memories/topics/runtime/ollama.md"
});

function setup({ delayMs = 0, overrides = {} } = {}) {
  const fact = ollama();
  const calls = [];
  const router = {
    calls,
    recall: async (req) => {
      calls.push({ ...req });
      if (delayMs) await new Promise((resolve) => setTimeout(resolve, delayMs));
      return { route: "B", items: [{ uri: fact.sourceUri }], documents: [{ parsed: { facts: [fact] } }], errors: [], degraded: false };
    }
  };
  const app = new MemoryReflexApp({ get: () => null }, makeConfig({
    activationPool: { enabled: true },
    initialRecall: { enabled: true, syncBudgetMs: 300 },
    budgets: { syncBudgetMs: 300 },
    ...overrides
  }), { router });
  return { app, fact, calls };
}

test("a new non-blocking R1 question gets one bounded Initial Recall before the first request", async () => {
  const { app, calls } = setup();
  await app.onAgentCreated(agent, "startup");
  const user = msg("Ollama 服务端的 timeout 是多少？");
  const d = await app.onPreStep({ agent, turn: 1, step: 1, messages: [user] }, { kind: "enter", messages: [user] });
  assert.equal(calls.filter((c) => c.sync).length, 1, "exactly one shared synchronous backend call");
  const need = [...app.store.get(agent.id).needs.values()].find((n) => n.ruleId === "R1");
  assert.equal(need.initialRecall, true);
  assert.equal(need.syncAttempted, true);
  assert.equal(d.messages.length, 2, "the verified candidate is available to the first model request");
});

test("a neutral new turn with no missing knowledge does not warm the pool", async () => {
  const { app, calls } = setup();
  await app.onAgentCreated(agent, "startup");
  const user = msg("记录：这是一条测试笔记。");
  await app.onPreStep({ agent, turn: 1, step: 1, messages: [user] }, { kind: "enter", messages: [user] });
  assert.equal(calls.length, 0, "no speculative backend call without a knowledge gap");
  assert.equal(app.store.get(agent.id).activationPool.stats().size, 0);
});

test("duplicate activation notes in one step do not compound", async () => {
  const { app, fact } = setup();
  await app.onAgentCreated(agent, "startup");
  const state = app.store.get(agent.id);
  app.noteActivation({ state, facts: [fact], mode: "active", lane: "task", source: "recall" });
  app.noteActivation({ state, facts: [fact], mode: "active", lane: "task", source: "selection" });
  assert.equal(state.activationPool.stats().updates, 1, "same fact and step are reinforced once");
  assert.equal(state.activationPool.stats().size, 1);
});

test("a later step in the same turn does not spend another Initial Recall budget", async () => {
  const { app, calls } = setup();
  await app.onAgentCreated(agent, "startup");
  const user = msg("Ollama 服务端的 timeout 是多少？");
  await app.onPreStep({ agent, turn: 1, step: 1, messages: [user] }, { kind: "enter", messages: [user] });
  await app.onPreStep({ agent, turn: 1, step: 2, messages: [] }, { kind: "enter", messages: [user] });
  assert.equal(calls.filter((c) => c.sync).length, 1);
});

test("a pool hit answers the first request without a backend call", async () => {
  const { app, fact, calls } = setup();
  await app.onAgentCreated(agent, "startup");
  const state = app.store.get(agent.id);
  state.activationPool.upsert(fact, { task: 0.9, entity: 0.9 }, { step: 0, lane: "task", source: "test-seed" });
  const user = msg("Ollama 服务端的 timeout 是多少？");
  const d = await app.onPreStep({ agent, turn: 1, step: 1, messages: [user] }, { kind: "enter", messages: [user] });
  assert.equal(calls.filter((c) => c.sync).length, 0);
  assert.equal(state.activationPool.stats().matchHits, 1);
  assert.equal(d.messages.length, 2, "selection still validates and injects the pool candidate");
});

test("a synchronous result past the deadline is discarded, not injected", async () => {
  const { app, calls } = setup({ delayMs: 80, overrides: { initialRecall: { enabled: true, syncBudgetMs: 50 }, budgets: { syncBudgetMs: 50 } } });
  await app.onAgentCreated(agent, "startup");
  const user = msg("Ollama 服务端的 timeout 是多少？");
  const d = await app.onPreStep({ agent, turn: 1, step: 1, messages: [user] }, { kind: "enter", messages: [user] });
  assert.equal(calls.filter((c) => c.sync).length, 1);
  assert.equal(d.messages.length, 1);
  const need = [...app.store.get(agent.id).needs.values()].find((n) => n.ruleId === "R1");
  assert.equal(need.status, "open");
});

test("Initial Recall off keeps R1 asynchronous and does not use the sync budget", async () => {
  const { app, calls } = setup({ overrides: { activationPool: { enabled: false }, initialRecall: { enabled: false } } });
  await app.onAgentCreated(agent, "startup");
  const user = msg("Ollama 服务端的 timeout 是多少？");
  await app.onPreStep({ agent, turn: 1, step: 1, messages: [user] }, { kind: "enter", messages: [user] });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls.filter((c) => c.sync).length, 0);
  assert.equal(app.store.get(agent.id).activationPool, null);
});

test("a real tool observation refreshes a matching pool entry without injecting", async () => {
  const { app, fact } = setup();
  await app.onAgentCreated(agent, "startup");
  const state = app.store.get(agent.id);
  state.activationPool.upsert(fact, { task: 0.2 }, { step: 0, lane: "task", source: "test-seed" });
  const before = [...state.activationPool.entries.values()][0].activation;
  await app.onToolResult(
    { agent, name: "pwsh", callId: "c1", arguments: "{}" },
    { isError: false, content: [{ type: "text", text: "Ollama 服务端 timeout=300 秒，连接正常。" }] }
  );
  const entry = [...state.activationPool.entries.values()][0];
  assert.ok(entry.activation > before, "the observation raises local activation");
  assert.equal(state.activationPool.stats().updates, 2);
  assert.equal(state.injections.size, 0, "pool update alone never injects");
});
