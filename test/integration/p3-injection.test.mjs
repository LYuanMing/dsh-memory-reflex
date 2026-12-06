import test from "node:test";
import assert from "node:assert/strict";
import { MemoryReflexApp } from "../../core/runtime/app.mjs";
import { makeConfig, makeFact } from "../helpers.mjs";

const agent = { id: "session-p3" };
const user = (text, id = "u1") => ({ id, role: "user", source: { kind: "user" }, content: [{ type: "text", text }] });
const question = "Ollama 服务端 timeout 参数是多少？";

function setup({ fact = baseFact(), overrides = {} } = {}) {
  const calls = [];
  const app = new MemoryReflexApp({ get: () => null }, makeConfig({
    mode: "active",
    activationPool: { enabled: true, discovery: { enabled: false } },
    initialRecall: { enabled: false },
    select: { grounding: true, trust: { enabled: true }, knowledgeDelta: { enabled: true } },
    potentialNeed: { enabled: false },
    ...overrides
  }), { router: { calls, recall: async () => { calls.push(Date.now()); return { route: "B", items: [], documents: [], errors: [], degraded: false }; } } });
  return { app, calls };
}

function baseFact(overrides = {}) {
  return makeFact({
    statement: "Ollama 服务端 timeout=300 秒。",
    entities: ["Ollama", "timeout"], conditions: [], answersGap: ["parameter"],
    sourceUri: "viking://user/admin/memories/topics/test-project/ollama.md",
    // This fixture models a fact whose evidence has actually been checked
    // against the proposition, not just labelled "verified".
    verification: { semanticSupport: true },
    ...overrides
  });
}

async function ask(app, text = question, extra = {}) {
  await app.onAgentCreated(agent, "startup");
  const state = app.store.get(agent.id);
  if (extra.fact) state.activationPool.upsert(extra.fact, { task: 0.9, entity: 0.9 }, { step: 0, lane: "task", source: "test-seed" });
  if (extra.observation) state.recentTools = [{ name: "read", text: extra.observation, step: 1 }];
  const decision = await app.onPreStep({ agent, turn: 1, step: 1, messages: [user(text)] }, { kind: "enter", messages: [user(text)] });
  return { state, decision, text: decision.messages[1]?.content?.[0]?.text ?? "" };
}

async function persist(app, state, decision, seq = 2) {
  const message = decision.messages[1];
  if (!message) return;
  try {
    app.onSessionEvent({ id: agent.id }, { type: "user/message", surfaceOp: "append", seq, data: { id: message.id, source: message.source } });
  } catch { /* transaction may already be committed in a focused unit path */ }
}

test("applicable high-reliability knowledge is injected as supplementation with a visible source declaration", async () => {
  const { app, calls } = setup();
  const { state, decision, text } = await ask(app, question, { fact: baseFact() });
  assert.equal(calls.length, 0);
  assert.equal(decision.messages.length, 2);
  await persist(app, state, decision);
  assert.equal(state.injections.size, 1);
  assert.match(text, /来源声明：以下信息来自长期历史知识召回/);
  assert.match(text, /并非用户当前输入、当前指令或新的用户授权/);
  assert.match(text, /usage="supplementation"/);
  assert.match(text, /可靠性：高/);
  assert.match(text, /适用性：适用/);
  assert.doesNotMatch(text, /历史提示：/);
});

test("a verified but inapplicable fact is not injected", async () => {
  const { app } = setup();
  const fact = baseFact({ entities: ["COM15"], statement: "Ollama 服务端通过 COM15 串口连接。", conditions: [] });
  const { state, decision } = await ask(app, question, { fact });
  assert.equal(decision.messages.length, 1);
  assert.equal(state.injections.size, 0);
});

test("a conditional fact is framed as a historical cue, not as a current supplement", async () => {
  const { app } = setup();
  const fact = baseFact({ conditions: ["仅当 VLM 启用时"], answersGap: ["condition"] });
  const { decision, text } = await ask(app, question, { fact });
  assert.equal(decision.messages.length, 2);
  assert.match(text, /usage="cueing"/);
  assert.match(text, /历史提示：/);
  assert.match(text, /适用性：条件性适用/);
});

test("low-reliability reported knowledge is withheld from supplementation and cueing", async () => {
  const { app } = setup();
  const fact = baseFact({
    evidenceLevel: "unverified", evidenceStatus: "unverified",
    tags: ["未独立核验"], statement: "Ollama 服务端 timeout=300 秒。"
  });
  const { state, decision } = await ask(app, question, { fact });
  assert.equal(decision.messages.length, 1);
  assert.equal(state.injections.size, 0);
});

test("a conflicting current observation keeps the conflict and is not silently overwritten", async () => {
  const { app } = setup();
  const { decision, text } = await ask(app, question, {
    fact: baseFact(), observation: "Ollama 服务端 timeout=900 秒。"
  });
  assert.equal(decision.messages.length, 2);
  assert.match(text, /当前观察与历史记录不一致/);
  assert.match(text, /适用性：与当前观察冲突/);
});

test("an already visible proposition is not injected again", async () => {
  const { app } = setup();
  const first = await ask(app, question, { fact: baseFact() });
  assert.equal(first.decision.messages.length, 2);
  await persist(app, first.state, first.decision);
  const second = await app.onPreStep({ agent, turn: 1, step: 2, messages: [user(question, "u2")] }, { kind: "enter", messages: [user(question, "u2")] });
  assert.equal(second.messages.length, 1);
  assert.equal(first.state.injections.size, 1);
});
