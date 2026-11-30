import test from "node:test";
import assert from "node:assert/strict";
import { FactApiClient, FACT_API_V2_VERSION } from "../../core/retrieval/fact-api.mjs";

const enabled = process.env.FACT_API_V2_LIVE === "1";
const baseUrl = process.env.FACT_API_V2_BASE_URL ?? "http://127.0.0.1:1946";
const apiKey = process.env.FACT_API_KEY ?? "";
const scope = process.env.FACT_API_SCOPE ?? "viking://user/admin/memories/topics/openviking/";

function liveClient() {
  return new FactApiClient({ baseUrl, apiKey, apiVersion: "v2", scopeUri: scope, timeoutMs: 5000 });
}

test("live KSC v2 health is current and read-only", { skip: !enabled }, async () => {
  const client = liveClient();
  const health = await client.ensureReady({ force: true });
  assert.equal(health.apiVersion, FACT_API_V2_VERSION);
  assert.ok(health.generation);
  assert.equal(health.readOnly, true);
  assert.equal(health.snapshotStatus, "current");
  assert.ok(health.assertions > 0);
  assert.ok(["complete", "partial", "unknown"].includes(health.corpusCompleteness));
});

test("live KSC v2 search returns assertions with lifecycle and eligibility", { skip: !enabled }, async () => {
  const client = liveClient();
  const result = await client.searchFacts({ query: "max_concurrent", limit: 5 });
  assert.ok(result.facts.length > 0);
  const fact = result.facts[0];
  assert.ok(fact.id.startsWith("asrt-"));
  assert.ok(fact.ksc?.knowledgeKey?.startsWith("kk:"));
  assert.ok(fact.ksc?.assertionRevision);
  assert.ok(["current", "historical", "superseded", "invalid", "unknown"].includes(fact.lifecycleStatus));
  assert.ok(["eligible", "conditional", "ineligible", null].includes(fact.eligibilityStatus));
  assert.ok(fact.sourceUri.startsWith(scope));
});

test("live KSC v2 resolves a current assertion by knowledge key", { skip: !enabled }, async () => {
  const client = liveClient();
  const result = await client.searchFacts({ query: "max_concurrent", limit: 5 });
  const key = result.facts[0].ksc?.knowledgeKey;
  assert.ok(key);
  const payload = await client.assertionCurrent(key);
  assert.ok(Array.isArray(payload.items));
  assert.ok(payload.items.length > 0);
  assert.equal(payload.registry_generation, client.lastHealth.generation);
});

test("live KSC v2 assertion relations and risk routes answer explicitly", { skip: !enabled }, async () => {
  const client = liveClient();
  const result = await client.searchFacts({ query: "max_concurrent", limit: 1 });
  const id = result.facts[0].id;
  const relations = await client.assertionRelations(id);
  assert.ok(Array.isArray(relations.edges));
  const risk = await client.assertionRisk(id);
  assert.equal(typeof risk.blocked_for_current, "boolean");
});
