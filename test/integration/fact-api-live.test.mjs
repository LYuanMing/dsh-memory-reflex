import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { FactApiClient } from "../../core/retrieval/fact-api.mjs";
import { isWithinScope } from "../../core/security/scope.mjs";

const LIVE = process.env.FACT_API_LIVE === "1";
const BASE_URL = process.env.FACT_API_BASE_URL || "http://127.0.0.1:1940";
const scope = "viking://user/admin/memories/topics/openviking/";

function keyFromEnv() {
  if (process.env.FACT_API_KEY) return process.env.FACT_API_KEY;
  const file = process.env.FACT_API_KEY_FILE;
  if (!file) return "";
  const parsed = JSON.parse(readFileSync(file, "utf8"));
  return parsed?.tokens?.[0]?.token ?? "";
}

test("live fact api health is authenticated by a key and read-only", { skip: !LIVE }, async () => {
  const client = new FactApiClient({ baseUrl: BASE_URL, scopeUri: scope, apiKey: keyFromEnv(), timeoutMs: 15000, apiVersion: "v1" });
  const health = await client.health();
  assert.equal(health.api_version, "fact-api-v1");
  assert.equal(health.read_only, true);
  assert.ok(health.registry.counts.facts > 0);
  assert.ok(health.sources.enabled);
});

test("live fact api search returns in-scope fresh facts with matching identity", { skip: !LIVE }, async () => {
  const client = new FactApiClient({ baseUrl: BASE_URL, scopeUri: scope, apiKey: keyFromEnv(), timeoutMs: 15000, apiVersion: "v1" });
  const result = await client.searchFacts({ query: "OpenViking", limit: 5 });
  assert.ok(result.facts.length > 0, "expected at least one current fact");
  for (const fact of result.facts) {
    assert.equal(fact.origin, "fact-api");
    assert.ok(isWithinScope(fact.sourceUri, scope), fact.sourceUri);
    assert.equal(fact.sourceStatus, "fresh");
    assert.match(fact.id, /^[A-Za-z0-9]+$/);
  }
  const first = result.facts[0];
  const resolved = await client.resolve(first.sourceUri, first.nativeId);
  assert.ok(resolved.facts.some((f) => f.factUid === first.factUid));
});

test("live fact api generation is pinned and mismatches are refused", { skip: !LIVE }, async () => {
  const probe = new FactApiClient({ baseUrl: BASE_URL, scopeUri: scope, apiKey: keyFromEnv(), timeoutMs: 15000, apiVersion: "v1" });
  const health = await probe.health();
  const generation = health.registry?.generated_at;
  assert.ok(generation, "the live registry must expose generated_at");
  const pinned = new FactApiClient({ baseUrl: BASE_URL, scopeUri: scope, apiKey: keyFromEnv(), timeoutMs: 15000, expectedGeneration: generation, apiVersion: "v1" });
  const ok = await pinned.searchFacts({ query: "OpenViking", limit: 3 });
  assert.ok(ok.facts.length > 0);
  assert.equal(pinned.lastHealth?.generation, generation);
  const wrong = new FactApiClient({ baseUrl: BASE_URL, scopeUri: scope, apiKey: keyFromEnv(), timeoutMs: 15000, expectedGeneration: "not-the-generation", apiVersion: "v1" });
  await assert.rejects(() => wrong.searchFacts({ query: "OpenViking", limit: 3 }), (error) =>
    error.name === "RetrievalError" && error.details?.code === "fact_api_generation_mismatch");
});

test("live fact api rejects a request without a key", { skip: !LIVE }, async () => {
  const client = new FactApiClient({ baseUrl: BASE_URL, scopeUri: scope, apiKey: "", apiKeyEnv: "NO_SUCH_FACT_API_KEY", timeoutMs: 15000, apiVersion: "v1" });
  await assert.rejects(() => client.searchFacts({ query: "OpenViking" }), (error) => error.name === "RetrievalError" && error.details?.status === 401);
});

test("live fact api topic prefix keeps a sibling project out", { skip: !LIVE }, async () => {
  const spark = "viking://user/admin/memories/topics/sparklink-eval/";
  const client = new FactApiClient({ baseUrl: BASE_URL, scopeUri: spark, apiKey: keyFromEnv(), timeoutMs: 15000, apiVersion: "v1" });
  const result = await client.searchFacts({ query: "串口", limit: 5 });
  assert.ok(result.facts.length > 0);
  for (const fact of result.facts) assert.ok(isWithinScope(fact.sourceUri, spark), fact.sourceUri);
});
