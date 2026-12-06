import test from "node:test";
import assert from "node:assert/strict";
import { MemoryReflexApp } from "../../core/runtime/app.mjs";
import { makeConfig, makeFact } from "../helpers.mjs";

const agent = { id: "session-sufficiency" };
const user = (text) => ({ id: "u1", role: "user", source: { kind: "user" }, content: [{ type: "text", text }] });

const correct = () => makeFact({
  statement: "Ollama 服务端 timeout=300 秒。",
  entities: ["Ollama", "timeout"], answersGap: ["parameter"],
  sourceUri: "viking://user/admin/memories/topics/test-project/ollama.md"
});
const wrong = () => makeFact({
  statement: "Ollama 服务端使用 COM15 串口。",
  entities: ["Ollama", "COM15"], answersGap: [],
  sourceUri: "viking://user/admin/memories/topics/test-project/wrong.md"
});
const stale = () => makeFact({
  id: "F001", nativeId: "F001",
  statement: "Ollama 服务端 timeout=300 秒。",
  entities: ["Ollama", "timeout"], answersGap: ["parameter"],
  sourceUri: "viking://user/admin/memories/topics/test-project/stale.md"
});
const fresh = () => makeFact({
  id: "F002", nativeId: "F002",
  statement: "Ollama 服务端 timeout=300 秒。",
  entities: ["Ollama", "timeout"], answersGap: ["parameter"],
  sourceUri: "viking://user/admin/memories/topics/test-project/fresh.md"
});

function setup({ delayMs = 0, route = "find", fact = correct(), factApi = null, overrides = {} } = {}) {
  const calls = [];
  const router = {
    calls,
    recall: async () => {
      calls.push(Date.now());
      if (delayMs) await new Promise((resolve) => setTimeout(resolve, delayMs));
      return { route: "B", items: [{ uri: fact.sourceUri }], documents: [{ parsed: { facts: [fact] } }], errors: [], degraded: false };
    }
  };
  const app = new MemoryReflexApp({ get: () => null }, makeConfig({
    activationPool: { enabled: true, discovery: { enabled: false } },
    initialRecall: { enabled: false },
    retrieval: { route, ...(factApi ? { factApi: { apiVersion: "v2", resolveTopicSuccessors: false } } : {}) },
    select: { grounding: true },
    ...overrides
  }), { router });
  if (factApi) app.factApi = factApi;
  return { app, calls };
}

async function ask(app) {
  const text = "Ollama 服务端的 timeout 是多少？";
  return app.onPreStep({ agent, turn: 1, step: 1, messages: [user(text)] }, { kind: "enter", messages: [user(text)] });
}

async function seed(app, fact, activation = 0.9) {
  await app.onAgentCreated(agent, "startup");
  const state = app.store.get(agent.id);
  state.activationPool.upsert(fact, { task: activation, entity: 0.9 }, { step: 0, lane: "task", source: "test-seed" });
  return state;
}

test("a sufficient pool candidate answers the first request with no backend call", async () => {
  const { app, calls } = setup();
  const state = await seed(app, correct());
  const d = await ask(app);
  assert.equal(calls.length, 0);
  assert.equal(d.messages.length, 2);
  assert.equal(state.poolMetrics.candidateHits, 1);
  assert.equal(state.poolMetrics.eligibleHits, 1);
  assert.equal(state.poolMetrics.sufficientHits, 1);
  assert.equal(state.poolMetrics.backfills, 0);
  assert.equal(state.poolHitNeedIds.size, 0, "a sufficient hit leaves no backfill marker");
});

test("a pool candidate that cannot answer the gap gets exactly one bounded backfill", async () => {
  const { app, calls } = setup();
  const state = await seed(app, wrong());
  const d = await ask(app);
  assert.equal(calls.length, 1, "one synchronous supplement");
  assert.equal(d.messages.length, 2);
  assert.equal(state.poolMetrics.candidateHits, 1);
  assert.equal(state.poolMetrics.eligibleHits, 0);
  assert.equal(state.poolMetrics.sufficientHits, 0);
  assert.equal(state.poolMetrics.backfills, 1);
  assert.equal(state.poolMetrics.backfillSuccess, 1);
});

test("a backend abstention does not block the turn and leaves an async supplement marker", async () => {
  const { app, calls } = setup({ route: "abstain", fact: wrong() });
  const state = await seed(app, wrong());
  const d = await ask(app);
  assert.equal(d.messages.length, 1);
  assert.equal(state.poolMetrics.backfills, 0);
  assert.equal(state.poolMetrics.backfillAsync, 1);
  assert.equal(state.injections.size, 0);
});

test("a sufficient pool candidate dropped by final qualification gets one post-gate supplement", async () => {
  const factApi = {
    apiVersion: "v2",
    lastHealth: { apiVersion: "v2", generation: null },
    searchFacts: async () => ({ facts: [], total: 0, refused: [], truncated: false }),
    resolve: async (uri, nativeId) => ({
      facts: [{
        id: nativeId, nativeId, sourceUri: uri,
        lifecycleStatus: nativeId === "F001" ? "superseded" : "current",
        eligibilityStatus: "eligible"
      }]
    })
  };
  const { app, calls } = setup({ fact: fresh(), factApi });
  const state = await seed(app, stale());
  const d = await ask(app);
  assert.equal(calls.length, 1, "one post-gate synchronous supplement");
  assert.equal(d.messages.length, 2);
  assert.equal(state.poolMetrics.sufficientHits, 1);
  assert.equal(state.poolMetrics.postGateBackfills, 1);
  assert.equal(state.poolMetrics.postGateBackfillSuccess, 1);
  assert.match(JSON.stringify(d.messages), /F002/);
  assert.doesNotMatch(JSON.stringify(d.messages), /生命周期:superseded/);
});

test("a backfill past the sync deadline is discarded and does not inject", async () => {
  const { app, calls } = setup({
    delayMs: 150, fact: correct(),
    overrides: { budgets: { syncBudgetMs: 80 }, initialRecall: { enabled: false, syncBudgetMs: 80 } }
  });
  const state = await seed(app, wrong());
  const d = await ask(app);
  assert.equal(calls.length, 1);
  assert.equal(d.messages.length, 1);
  assert.equal(state.poolMetrics.backfills, 1);
  assert.equal(state.poolMetrics.backfillSuccess, 0);
  assert.equal(state.injections.size, 0);
});
