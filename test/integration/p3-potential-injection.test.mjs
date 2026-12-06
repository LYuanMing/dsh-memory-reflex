import test from "node:test";
import assert from "node:assert/strict";
import { MemoryReflexApp } from "../../core/runtime/app.mjs";
import { makeConfig, makeFact } from "../helpers.mjs";

const user = (text, id = "u1") => ({ id, role: "user", source: { kind: "user" }, content: [{ type: "text", text }] });
const sleep = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));
async function settle(times = 20) {
  for (let i = 0; i < times; i += 1) {
    await new Promise((resolve) => setImmediate(resolve));
    await sleep(2);
  }
}

function factFor(overrides = {}) {
  return makeFact({
    statement: "DAO 路由注册必须先等待 ACK 门控，否则出现 NO_ROUTE。",
    entities: ["DAO", "ACK"],
    conditions: ["仅当 VLM 遥测已启用"],
    answersGap: ["condition", "parameter"],
    sourceUri: "viking://user/admin/memories/topics/test-project/dao.md",
    ...overrides
  });
}

function setup({ authority = "active_isolated", fact = factFor(), overrides = {} } = {}) {
  const agent = { id: "session-p3-potential-" + authority + "-" + Math.random().toString(36).slice(2) };
  const calls = [];
  const router = {
    calls,
    recall: async (req) => {
      calls.push({ ...req });
      return {
        route: "B",
        items: [{ uri: fact.sourceUri }],
        documents: [{ parsed: { facts: [fact] } }],
        errors: [],
        degraded: false
      };
    }
  };
  const app = new MemoryReflexApp({ get: () => null }, makeConfig({
    mode: "active",
    activationPool: { enabled: true },
    initialRecall: { enabled: false },
    select: { grounding: true, trust: { enabled: true }, knowledgeDelta: { enabled: true } },
    potentialNeed: { enabled: true, injectionAuthority: authority, minActivation: 0 },
    ...overrides
  }), { router });
  return { app, agent, calls };
}

async function twoTurns(app, agent) {
  await app.onAgentCreated(agent, "startup");
  const state = app.store.get(agent.id);
  const first = "现在开始实现 DAO 路由注册机制。";
  const turn1 = await app.onPreStep(
    { agent, turn: 1, step: 1, messages: [user(first)] },
    { kind: "enter", messages: [user(first)] }
  );
  await settle();
  const second = "继续实现 DAO 路由注册机制，并补齐缺失的配置。";
  const turn2 = await app.onPreStep(
    { agent, turn: 2, step: 1, messages: [user(second, "u2")] },
    { kind: "enter", messages: [user(second, "u2")] }
  );
  return { state, turn1, turn2 };
}

function persist(app, agent, decision) {
  const message = decision.messages[1];
  if (!message) return null;
  return app.onSessionEvent(
    { id: agent.id },
    { type: "user/message", surfaceOp: "append", seq: 2, data: { id: message.id, source: message.source } }
  );
}

test("an accepted potential need is admitted and reaches the request as a historical cue", async () => {
  const { app, agent, calls } = setup();
  const { state, turn1, turn2 } = await twoTurns(app, agent);
  assert.equal(turn1.messages.length, 1, "discovery itself does not inject");
  assert.ok(state.discovery.prepared >= 1, "turn 1 activated a candidate");
  assert.equal(state.activationPool.stats().size, 1);
  assert.equal(turn2.messages.length, 2, "the accepted potential need produced one injection block");
  const proposals = [...state.potentialNeeds.values()];
  assert.equal(proposals.length, 1);
  assert.equal(proposals[0].adjudication.status, "accepted");
  assert.equal(proposals[0].adjudication.usage, "cueing");
  assert.equal(typeof proposals[0].adjudication.delta, "number");
  assert.equal(proposals[0].delta.increment > 0, true);
  assert.equal(proposals[0].authority, "active_isolated");
  const admitted = [...state.needs.values()].filter((n) => n.ruleId === "P3-POTENTIAL");
  assert.equal(admitted.length, 1);
  assert.equal(admitted[0].source.implementation, "active_isolated");
  assert.equal(admitted[0].structure.conditions[0], "仅当 VLM 遥测已启用");
  const text = turn2.messages[1].content[0].text;
  assert.match(text, /来源声明：以下信息来自长期历史知识召回/);
  assert.match(text, /usage="cueing"/);
  assert.match(text, /历史提示：/);
  assert.match(text, /条件：仅当 VLM 遥测已启用/);
  assert.doesNotMatch(text, /usage="supplementation"/);
  assert.equal(calls.length, 1, "the pool did not need a second backend query");
  // A formatted block is not a committed injection. Until the host reports the
  // message as appended, the ledger must stay empty; this is the exact gap the
  // controlled I2/I3 harness exposed when it only checked hasBlock.
  assert.equal(state.injections.size, 0);
  assert.equal(app.ledger.bySession.get(state.sessionId)?.length ?? 0, 0);
  assert.equal(app.transactions.pending().length, 1);
  persist(app, agent, turn2);
  assert.equal(state.injections.size, 1);
  assert.equal(app.transactions.pending().length, 0);
  const ledger = app.ledger.bySession.get(state.sessionId) ?? [];
  assert.equal(ledger.length, 1);
  assert.equal(ledger[0].requestEvidence, "surface_inferred");
  assert.equal(ledger[0].facts.length, 1);
  assert.deepEqual(ledger[0].needIds, [admitted[0].id]);
});

test("proposal_only records the same adjudication without admitting or injecting", async () => {
  const { app, agent, calls } = setup({ authority: "proposal_only" });
  const { state, turn2 } = await twoTurns(app, agent);
  const proposals = [...state.potentialNeeds.values()];
  assert.equal(proposals.length, 1);
  assert.equal(proposals[0].adjudication.status, "accepted");
  assert.equal(proposals[0].authority, "proposal_only");
  assert.equal([...state.needs.values()].filter((n) => n.ruleId === "P3-POTENTIAL").length, 0);
  assert.equal(turn2.messages.length, 1);
  assert.equal(state.injections.size, 0);
  assert.equal(calls.length, 1);
});

test("low-reliability knowledge stays uncertain and never becomes an active potential need", async () => {
  const fact = factFor({ evidenceLevel: "unverified", evidenceStatus: "unverified", tags: ["未独立核验"] });
  const { app, agent } = setup({ fact });
  const { state, turn2 } = await twoTurns(app, agent);
  const proposals = [...state.potentialNeeds.values()];
  assert.equal(proposals.length, 1);
  assert.notEqual(proposals[0].adjudication.status, "accepted");
  assert.equal([...state.needs.values()].filter((n) => n.ruleId === "P3-POTENTIAL").length, 0);
  assert.equal(turn2.messages.length, 1);
});
