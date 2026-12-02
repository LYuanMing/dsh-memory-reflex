import test from "node:test";
import assert from "node:assert/strict";
import { MemoryReflexApp } from "../../core/runtime/app.mjs";
import { makeConfig, makeFact } from "../helpers.mjs";

const agent = { id: "session-fact-api" };
const msg = (text) => ({ id: "m-" + Math.random(), role: "user", source: { kind: "user" }, content: [{ type: "text", text }] });
const fact = makeFact({ id: "F777", nativeId: "F007", origin: "fact-api", statement: "固件 v1.4 需要串口 COM15。", answersGap: ["version", "condition"], entities: ["COM15", "v1.4"] });

function records() { return []; }
function makeApp(factApi) {
  const decisions = { records: [], write(kind, fields = {}) { this.records.push({ kind, ...fields }); } };
  const failures = { records: [], write(kind, fields = {}) { this.records.push({ kind, ...fields }); } };
  const app = new MemoryReflexApp({ get: () => null }, makeConfig(), {
    router: { recall: async () => ({ route: "B", items: [], documents: [], errors: [], degraded: true }) },
    factApi, decisionLogger: decisions, failureLogger: failures
  });
  app.testLogs = { decisions, failures };
  return app;
}

test("fact api candidates can enter the pool when topic recall returns nothing", async () => {
  let calls = 0;
  const factApi = { async searchFacts() { calls++; return { facts: [fact], refused: [], total: 1, truncated: false }; } };
  const app = makeApp(factApi);
  await app.onAgentCreated(agent, "startup");
  const user = msg("必须用 COM15 烧录，固件版本是多少？");
  const d = await app.onPreStep({ agent, turn: 1, step: 1, messages: [user] }, { kind: "enter", messages: [user] });
  assert.ok(calls >= 1);
  assert.equal(d.messages.length, 2, JSON.stringify(d.messages));
  const decisions = app.testLogs.decisions.records ?? [];
  const query = decisions.find((r) => r.kind === "fact_api_query" && r.returned === 1);
  assert.ok(query);
  assert.deepEqual(query.facts.map((f) => f.id), ["F777"]);
  const decision = decisions.find((r) => r.kind === "pre_step_decision");
  assert.deepEqual(decision.selectedOrigins, { "fact-api": 1 });
  assert.deepEqual(decision.candidates.find((c) => c.candidateOrigins["fact-api"] >= 1).candidateOrigins, { "fact-api": 1 });
});

test("fact api failure falls back to topic recall without breaking the step", async () => {
  const factApi = { async searchFacts() { throw new Error("ECONNREFUSED"); } };
  const app = makeApp(factApi);
  await app.onAgentCreated(agent, "startup");
  const user = msg("必须用 COM15 烧录，固件版本是多少？");
  const d = await app.onPreStep({ agent, turn: 1, step: 1, messages: [user] }, { kind: "enter", messages: [user] });
  assert.equal(d.messages.length, 1);
  const failures = app.testLogs.failures.records ?? [];
  assert.ok(failures.some((r) => r.kind === "fact_api_failed" && r.fallback === "topic"));
});

test("async knowledge recall also queries the fact api", async () => {
  let calls = 0;
  const factApi = { async searchFacts() { calls++; return { facts: [fact], refused: [], total: 1, truncated: false }; } };
  const app = makeApp(factApi);
  await app.onAgentCreated(agent, "startup");
  const user = msg("COM15 烧录需要什么配置？");
  const first = await app.onPreStep({ agent, turn: 1, step: 1, messages: [user] }, { kind: "enter", messages: [user] });
  assert.equal(first.messages.length, 1, "async recall must not block the first step");
  await app.recall.drain();
  assert.ok(calls >= 1);
  const second = await app.onPreStep({ agent, turn: 1, step: 2, messages: [] }, { kind: "enter", messages: [user] });
  assert.equal(second.messages.length, 2, JSON.stringify(second.messages));
  assert.ok(app.testLogs.decisions.records.some((r) => r.kind === "fact_api_query"));
});

test("a Fact API generation change purges old-registry facts and candidates", async () => {
  const app = makeApp({ async searchFacts() { return { facts: [], refused: [], total: 0, truncated: false }; } });
  const state = app.store.ensure("session-generation");
  const oldFact = makeFact({ id: "F-OLD", nativeId: "F003", origin: "fact-api", apiGeneration: "g1", statement: "旧版事实。" });
  const newFact = makeFact({ id: "F-NEW", nativeId: "F004", origin: "fact-api", apiGeneration: "g2", statement: "新版事实。" });
  state.facts.set(oldFact.id, oldFact);
  state.candidates.set("need-x", { needId: "need-x", facts: [oldFact], route: "find" });
  app.graphFor(state, "active").addFact(oldFact);
  state.factApiGeneration = "g1";
  const changed = app.applyFactApiGeneration(state, state, "g2");
  assert.equal(changed.changed, true);
  assert.equal(changed.previous, "g1");
  assert.equal(state.facts.has("F-OLD"), false);
  assert.equal(state.candidates.has("need-x"), false);
  assert.equal(app.graphFor(state, "active").get("F-OLD"), null);
  assert.ok(app.testLogs.decisions.records.some((r) => r.kind === "fact_api_generation_changed" && r.removedFacts === 1));
  const stable = app.applyFactApiGeneration(state, state, "g2");
  assert.equal(stable.changed, false);
  assert.equal(state.factApiGeneration, "g2");
  assert.ok(newFact);
});

test("async recall invalidates the old Fact API generation before merging", async () => {
  const oldFact = makeFact({ id: "F-ASYNC-OLD", nativeId: "F011", origin: "fact-api", apiGeneration: "g1", statement: "旧版注册表事实。" });
  const newFact = makeFact({ id: "F-ASYNC-NEW", nativeId: "F012", origin: "fact-api", apiGeneration: "g2", statement: "新版注册表事实。" });
  const factApi = {
    lastHealth: { generation: "g1" },
    async searchFacts() {
      this.lastHealth = { generation: "g2" };
      return { facts: [newFact], refused: [], total: 1, truncated: false };
    }
  };
  const app = makeApp(factApi);
  await app.onAgentCreated(agent, "startup");
  const state = app.store.get(agent.id);
  state.factApiGeneration = "g1";
  state.facts.set(oldFact.id, oldFact);
  state.candidates.set("need-used-to-hold-old-registry", { needId: "need-used-to-hold-old-registry", facts: [oldFact], route: "find" });
  app.graphFor(state, "active").addFact(oldFact);
  const user = msg("COM15 烧录需要什么配置？");
  await app.onPreStep({ agent, turn: 1, step: 1, messages: [user] }, { kind: "enter", messages: [user] });
  await app.recall.drain();
  assert.equal(state.factApiGeneration, "g2");
  assert.equal(state.facts.has(oldFact.id), false, "old generation fact must be removed after async ready");
  assert.equal(state.candidates.has("need-used-to-hold-old-registry"), false, "old generation-only candidate must be removed");
  assert.ok(app.testLogs.decisions.records.some((r) => r.kind === "fact_api_generation_changed"
    && r.previous === "g1" && r.generation === "g2" && r.removedFacts === 1));
});
