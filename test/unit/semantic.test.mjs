import test from "node:test";
import assert from "node:assert/strict";
import { SemanticAssessor } from "../../core/select/semantic.mjs";
import { makeConfig } from "../helpers.mjs";

const response = (body) => ({ ok: true, text: async () => JSON.stringify(body), json: async () => body });

test("tier2 is explicitly disabled by default", async () => {
  const a = new SemanticAssessor(makeConfig());
  assert.equal(a.enabled, false);
  assert.equal((await a.assess({ need: {}, fact: {} })).method, "disabled");
});

test("enabled tier2 parses a strict JSON verdict", async () => {
  const config = makeConfig({ tier2: { enabled: true, endpoint: "http://127.0.0.1:1/x" } });
  const a = new SemanticAssessor(config, {
    fetchImpl: async () => response({ choices: [{ message: { content: JSON.stringify({ covers: true, confidence: 0.8, reason: "ok" }) } }] })
  });
  const out = await a.assess({ need: { kind: "knowledge", gap: { type: "definition" }, question: "q" }, fact: { statement: "s" } });
  assert.equal(out.ok, true);
  assert.equal(out.confidence, 0.8);
});

test("malformed tier2 fails open to unknown", async () => {
  const config = makeConfig({ tier2: { enabled: true, endpoint: "http://127.0.0.1:1/x" } });
  const a = new SemanticAssessor(config, { fetchImpl: async () => response({ choices: [{ message: { content: "not json" } }] }) });
  const out = await a.assess({ need: { gap: {} }, fact: { statement: "s" } });
  assert.equal(out.ok, null);
  assert.equal(out.reason, "fail_open");
});

test("ollama style disables thinking and reads message.content", async () => {
  const config = makeConfig({ tier2: { enabled: true, apiStyle: "ollama", endpoint: "http://127.0.0.1:11434/api/chat", model: "qwen3.5:4b" } });
  let seen = null;
  const a = new SemanticAssessor(config, {
    fetchImpl: async (_url, init) => {
      seen = JSON.parse(init.body);
      return response({ message: { content: JSON.stringify({ covers: false, confidence: 0.2, reason: "no" }) } });
    }
  });
  const out = await a.assess({ need: { gap: { type: "condition" }, question: "q" }, fact: { statement: "s" } });
  assert.equal(out.ok, false);
  assert.equal(seen.think, false);
  assert.equal(seen.format, "json");
});


test("tier2 decision understanding is cached and does not invent a decision", async () => {
  const config = makeConfig({ tier2: { enabled: true, endpoint: "http://127.0.0.1:1/x", model: "m" } });
  let calls = 0;
  const a = new SemanticAssessor(config, {
    fetchImpl: async () => {
      calls++;
      return response({ choices: [{ message: { content: JSON.stringify({ pendingDecision: "选择 COM15 的波特率", status: "uncertain", confidence: 0.7, missingKnowledge: [{ entity: "COM15", attribute: "parameter" }] }) } }] });
    }
  });
  const frame = { decisionKey: "df-1", objective: "配置串口", observation: [{ summary: "读取配置" }], pendingDecision: null, knownKnowledge: [], requiredKnowledge: [], missingKnowledge: [], constraints: [] };
  const first = await a.understandDecision({ frame });
  const second = await a.understandDecision({ frame });
  assert.equal(first.ok, true);
  assert.equal(first.pendingDecision, "选择 COM15 的波特率");
  assert.equal(second.cached, true);
  assert.equal(calls, 1);
});


test("joint semantic assessment validates enums and never invents fact ids", async () => {
  const config = makeConfig({ tier2: { enabled: true, endpoint: "http://127.0.0.1:1/x", model: "m" } });
  let seen = null;
  const a = new SemanticAssessor(config, {
    fetchImpl: async (_url, init) => {
      seen = JSON.parse(init.body);
      return response({ choices: [{ message: { content: JSON.stringify({ need: "yes", covered: "no", applicability: "conditional", action: "cue", selected_fact_ids: ["S01-C1", "S99"], necessary_delta: { statement: true, conditions: ["ACK"], exceptions: [], evidence: false }, risk: "medium", confidence: 0.8, evidence: [{ fact_id: "S01-C1", quote: "ACK" }, { fact_id: "S99", quote: "x" }], abstain_reason: null }) } }], usage: { total_tokens: 42 } });
    }
  });
  const out = await a.assessJoint({ caseRecord: { id: "S01", taskContext: "t", decisionContext: "d", visibleContext: ["v"], candidates: [{ id: "S01-C1", statement: "s", conditions: ["ACK"], evidenceLevel: "verified", verification: { semanticSupport: true } }] } });
  assert.equal(out.ok, true);
  assert.equal(out.action, "cue");
  assert.deepEqual(out.selectedFactIds, ["S01-C1"]);
  assert.equal(out.evidence.length, 2);
  assert.equal(seen.max_tokens, 1200);
  assert.equal(seen.temperature, 0);
  assert.equal(seen.top_p, 1);
  assert.deepEqual(seen.response_format, { type: "json_object" });
});

test("tier2 fact-set assessment only returns supplied ids", async () => {
  const config = makeConfig({ tier2: { enabled: true, endpoint: "http://127.0.0.1:1/x", model: "m" } });
  const a = new SemanticAssessor(config, {
    fetchImpl: async () => response({ choices: [{ message: { content: JSON.stringify({ covered: true, selectedFactIds: ["F001", "F999"], confidence: 0.8, reason: "ok" }) } }] })
  });
  const out = await a.assessFactSet({ need: { id: "n1", question: "q", gap: { type: "parameter" } }, facts: [{ id: "F001", statement: "s", revision: "r1" }] });
  assert.equal(out.ok, true);
  assert.deepEqual(out.selectedFactIds, ["F001"]);
});
