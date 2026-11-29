import test from "node:test";
import assert from "node:assert/strict";
import { MemoryReflexApp } from "../../core/runtime/app.mjs";
import { makeConfig, makeFact } from "../helpers.mjs";

const agent = { id: "session-fact-api" };
const msg = (text) => ({ id: "m-" + Math.random(), role: "user", source: { kind: "user" }, content: [{ type: "text", text }] });
const fact = makeFact({ id: "F777", nativeId: "F007", statement: "固件 v1.4 需要串口 COM15。", answersGap: ["version", "condition"], entities: ["COM15", "v1.4"] });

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
  assert.ok(decisions.some((r) => r.kind === "fact_api_query" && r.returned === 1));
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
