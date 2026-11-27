import test from "node:test";
import assert from "node:assert/strict";
import { SemanticAssessor } from "../../core/select/semantic.mjs";
import { makeConfig } from "../helpers.mjs";

test("tier2 is explicitly disabled by default", async () => {
  const a = new SemanticAssessor(makeConfig());
  assert.equal(a.enabled, false);
  assert.equal((await a.assess({ need: {}, fact: {} })).method, "disabled");
});

test("enabled tier2 parses a strict JSON verdict", async () => {
  const config = makeConfig({ tier2: { enabled: true, endpoint: "http://127.0.0.1:1/x" } });
  const a = new SemanticAssessor(config, {
    fetchImpl: async () => ({ ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify({ covers: true, confidence: 0.8, reason: "ok" }) } }] }) })
  });
  const out = await a.assess({ need: { kind: "knowledge", gap: { type: "definition" }, question: "q" }, fact: { statement: "s" } });
  assert.equal(out.ok, true);
  assert.equal(out.confidence, 0.8);
});

test("malformed tier2 fails open to unknown", async () => {
  const config = makeConfig({ tier2: { enabled: true, endpoint: "http://127.0.0.1:1/x" } });
  const a = new SemanticAssessor(config, { fetchImpl: async () => ({ ok: true, json: async () => ({ choices: [{ message: { content: "not json" } }] }) }) });
  const out = await a.assess({ need: { gap: {} }, fact: { statement: "s" } });
  assert.equal(out.ok, null);
  assert.equal(out.reason, "fail_open");
});
