import test from "node:test";
import assert from "node:assert/strict";
import { FactApiClient, factFromApiRecord, evidenceLevelFromApi } from "../../core/retrieval/fact-api.mjs";
import { factIdentity } from "../../core/facts/identity.mjs";
import { normalizeConfig } from "../../core/config/schema.mjs";

const scope = "viking://user/admin/memories/topics/test-project/";
const uri = scope + "state.md";
const record = {
  fact_uid: "fact-abc",
  topic_uri: uri,
  local_fact_id: "F003",
  statement: "max_concurrent 默认值是 4。",
  conditions: { platform: ["windows"] },
  evidence_level: "config:verified",
  lifecycle_status: "current",
  status: "current",
  source_revision: { uri, sha256: "doc-sha-1", version: "3" },
  source_status: "fresh"
};

const generation = "2026-11-29T09:00:00.000000Z";
function healthPayload(overrides = {}) {
  return {
    api_version: "fact-api-v1",
    registry: { generated_at: generation, validated: true, read_only: true, counts: { facts: 10144, topics: 367 } },
    read_only: true,
    ...overrides
  };
}

function clientWith(handler, overrides = {}) {
  return new FactApiClient({ apiVersion: "v1",
    scopeUri: scope, apiKey: "k-test", requireFresh: true,
    fetchImpl: async (url, init) => {
      const text = String(url);
      if (text.includes("/v1/health")) {
        return new Response(JSON.stringify(healthPayload()), { status: 200, headers: { "content-type": "application/json" } });
      }
      if (handler) handler(url, init);
      return new Response(JSON.stringify({ items: [record], total: 1 }), { status: 200, headers: { "content-type": "application/json" } });
    },
    ...overrides
  });
}

test("a fresh Fact API record keeps the same identity as a parsed topic fact", () => {
  const out = factFromApiRecord(record, { scopeUri: scope, generation: "gen-1" });
  assert.equal(out.ok, true);
  assert.equal(out.fact.apiGeneration, "gen-1");
  const expected = factIdentity({ nativeId: "F003", scopeUri: scope, uri, docRevision: "doc-sha-1", statement: record.statement });
  assert.equal(out.fact.id, expected.id);
  assert.equal(out.fact.revision, expected.revision);
  assert.equal(out.fact.sourceStatus, "fresh");
  assert.deepEqual(out.fact.conditions, ["platform=windows"]);
  assert.equal(out.fact.evidenceLevel, "config");
  assert.equal(out.fact.assertionType, "assertion");
});

test("stale, unknown-freshness and out-of-scope records are refused, never repaired", () => {
  assert.equal(factFromApiRecord({ ...record, source_status: "stale" }, { scopeUri: scope }).reason, "stale_source");
  assert.equal(factFromApiRecord({ ...record, source_status: "unknown" }, { scopeUri: scope }).reason, "freshness_unknown");
  assert.equal(factFromApiRecord({ ...record, topic_uri: "viking://user/admin/memories/topics/other/x.md" }, { scopeUri: scope }).reason, "scope_mismatch");
  const staleAllowed = factFromApiRecord({ ...record, source_status: "stale" }, { scopeUri: scope, allowStale: true, requireFresh: false });
  assert.equal(staleAllowed.ok, true);
});

test("search sends the api key and parses facts", async () => {
  let seen = null;
  const client = clientWith((url, init) => { seen = { url: String(url), headers: init.headers }; });
  const result = await client.searchFacts({ query: "max_concurrent", limit: 5 });
  assert.equal(result.facts.length, 1);
  assert.equal(result.facts[0].nativeId, "F003");
  assert.equal(result.facts[0].apiGeneration, generation);
  assert.equal(seen.headers["x-api-key"], "k-test");
  assert.match(seen.url, /q=max_concurrent/);
  assert.match(seen.url, /include_stale=false/);
  assert.match(seen.url, /topic_prefix=viking%3A%2F%2Fuser%2Fadmin%2Fmemories%2Ftopics%2Ftest-project%2F/);
});

test("401 is a typed refusal and never becomes an empty success", async () => {
  const client = new FactApiClient({ apiVersion: "v1", scopeUri: scope, apiKey: "wrong", fetchImpl: async () => new Response('{"error":{"code":"invalid_api_key"}}', { status: 401 }) });
  await assert.rejects(() => client.searchFacts({ query: "x" }), (error) => error.name === "RetrievalError" && error.details?.status === 401);
});

test("malformed JSON is a typed refusal", async () => {
  const client = new FactApiClient({ apiVersion: "v1", scopeUri: scope, apiKey: "k", fetchImpl: async () => new Response("not-json", { status: 200 }) });
  await assert.rejects(() => client.searchFacts({ query: "x" }), /non-JSON/);
});

test("empty query never calls the backend", async () => {
  let calls = 0;
  const client = new FactApiClient({ apiVersion: "v1", scopeUri: scope, apiKey: "k", fetchImpl: async () => { calls++; return new Response("{}", { status: 200 }); } });
  const result = await client.searchFacts({ query: "   " });
  assert.equal(calls, 0);
  assert.deepEqual(result.facts, []);
});

test("fact api configuration defaults off and enforces loopback", () => {
  const cfg = normalizeConfig({ mode: "shadow", scope: { project: "test-project" } });
  assert.equal(cfg.retrieval.factApi.enabled, false);
  assert.throws(() => normalizeConfig({ mode: "shadow", scope: { project: "test-project" }, retrieval: { factApi: { enabled: true, baseUrl: "http://10.0.0.5:1940" } } }), /loopback/);
  const ok = normalizeConfig({ mode: "shadow", scope: { project: "test-project" }, retrieval: { factApi: { enabled: true, apiKeyEnv: "FACT_API_KEY" } } });
  assert.equal(ok.retrieval.factApi.enabled, true);
  assert.equal(ok.retrieval.factApi.expectedGeneration, "");
  assert.equal(ok.retrieval.factApi.requireValidated, true);
  assert.equal(ok.retrieval.factApi.requireReadOnly, true);
  assert.equal(ok.retrieval.factApi.healthTtlMs, 60000);
  const pinned = normalizeConfig({ mode: "shadow", scope: { project: "test-project" }, retrieval: { factApi: { enabled: true, expectedGeneration: "gen-1" } } });
  assert.equal(pinned.retrieval.factApi.expectedGeneration, "gen-1");
  assert.throws(() => normalizeConfig({ mode: "shadow", scope: { project: "test-project" }, retrieval: { factApi: { enabled: true, healthTtlMs: 700000 } } }), /healthTtlMs/);
});

test("a generation mismatch is a typed refusal, not a silent mix", async () => {
  const client = clientWith(() => {}, { expectedGeneration: "other-generation" });
  await assert.rejects(() => client.searchFacts({ query: "x" }), (error) =>
    error.name === "RetrievalError" && error.details?.code === "fact_api_generation_mismatch" && error.details?.actual === generation);
});

test("unvalidated or writable registries are refused", async () => {
  const unvalidated = new FactApiClient({ apiVersion: "v1",
    scopeUri: scope, apiKey: "k",
    fetchImpl: async () => new Response(JSON.stringify(healthPayload({ registry: { generated_at: generation, validated: false, read_only: true } })), { status: 200 })
  });
  await assert.rejects(() => unvalidated.searchFacts({ query: "x" }), (error) => error.details?.code === "fact_api_not_ready" && error.details?.reason === "not_validated");
  const writable = new FactApiClient({ apiVersion: "v1",
    scopeUri: scope, apiKey: "k",
    fetchImpl: async () => new Response(JSON.stringify(healthPayload({ registry: { generated_at: generation, validated: true, read_only: false }, read_only: false })), { status: 200 })
  });
  await assert.rejects(() => writable.searchFacts({ query: "x" }), (error) => error.details?.code === "fact_api_not_ready" && error.details?.reason === "not_read_only");
});

test("a healthy generation is cached for the configured TTL", async () => {
  let healthCalls = 0;
  let failHealth = false;
  const client = new FactApiClient({ apiVersion: "v1",
    scopeUri: scope, apiKey: "k", healthTtlMs: 60000,
    fetchImpl: async (url) => {
      if (String(url).includes("/v1/health")) {
        healthCalls++;
        if (failHealth) return new Response("boom", { status: 500 });
        return new Response(JSON.stringify(healthPayload()), { status: 200 });
      }
      return new Response(JSON.stringify({ items: [record], total: 1 }), { status: 200 });
    }
  });
  await client.searchFacts({ query: "first" });
  failHealth = true;
  const second = await client.searchFacts({ query: "second" });
  assert.equal(second.facts.length, 1);
  assert.equal(healthCalls, 1);
  assert.equal(client.lastHealth?.generation, generation);
});

test("healthTtlMs=0 revalidates before every search", async () => {
  let healthCalls = 0;
  const client = new FactApiClient({ apiVersion: "v1",
    scopeUri: scope, apiKey: "k", healthTtlMs: 0,
    fetchImpl: async (url) => {
      if (String(url).includes("/v1/health")) healthCalls++;
      return new Response(JSON.stringify(String(url).includes("/v1/health") ? healthPayload() : { items: [record], total: 1 }), { status: 200 });
    }
  });
  await client.searchFacts({ query: "a" });
  await client.searchFacts({ query: "b" });
  assert.equal(healthCalls, 2);
});

test("evidence levels are mapped from the API base tag", () => {
  assert.equal(evidenceLevelFromApi("observation:unspecified"), "observation");
  assert.equal(evidenceLevelFromApi("verified"), "verified");
  assert.equal(evidenceLevelFromApi("bogus:x"), "observation");
  assert.equal(evidenceLevelFromApi("configuration:reported"), "config");
  assert.equal(evidenceLevelFromApi("hypothesis:unverified"), "assumption");
});
