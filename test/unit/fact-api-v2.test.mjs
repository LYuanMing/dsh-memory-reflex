import test from "node:test";
import assert from "node:assert/strict";
import { FactApiClient, assertionToFact, factFromApiRecord, FACT_API_V2_VERSION } from "../../core/retrieval/fact-api.mjs";

const scope = "viking://user/admin/memories/topics/test-project/";
const topic = scope + "state.md";
const generation = "gen-d71ec77d894471682c7e4dbe";

function assertion(overrides = {}) {
  return {
    schema: "ksc-assertion-v1",
    assertion_id: "asrt-abc123",
    assertion_revision: 3,
    knowledge_key: "kk:v1:configuration:vlm:timeout",
    identity_status: "resolved",
    assertion_type: "configuration",
    claim: { owner: "vlm", predicate: "timeout", value: 300, unit: "s", value_kind: "number", polarity: 1, text: "vlm timeout=300" },
    shared_conditions: { platform: ["windows"] },
    local_conditions: {},
    exceptions: [],
    source_facts: [{
      fact_uid: "fact-abc123",
      topic_uri: topic,
      local_fact_id: "F010",
      original_text: "- F010 [配置；已验证] vlm timeout: 300 秒。",
      source_revision: { uri: topic, sha256: "doc-sha-v2", version: "4" }
    }],
    evidence_refs: [{ evidence_id: "ev-1", source_uri: topic }],
    lifecycle_status: "current",
    lifecycle_basis: "derived_supported",
    evidence_status: "verified",
    source_status: "fresh",
    resolution_status: "resolved",
    eligibility: { status: "eligible", use: "current_value" },
    risk: { blocked_for_current: false, summary: { confirmed: 0, committed: 0, suspected: 0 } },
    supersedes: [],
    superseded_by: [],
    ...overrides
  };
}

function health(overrides = {}) {
  return {
    schema_version: FACT_API_V2_VERSION,
    registry_generation: generation,
    relation_revision: 1,
    semantic_checkpoint: "sem-1",
    corpus_completeness: "partial",
    read_only: true,
    snapshot_status: "current",
    counts: { assertions: 10, topics: 3 },
    registry: { ok: true, read_only: true, generation, counts: { assertions: 10, topics: 3 } },
    ...overrides
  };
}

function client({ assertionPayload, healthPayload = health(), overrides = {} } = {}) {
  return new FactApiClient({
    scopeUri: scope, apiKey: "k-test", apiVersion: "v2",
    fetchImpl: async (url) => {
      const text = String(url);
      if (text.includes("/v2/health")) return new Response(JSON.stringify(healthPayload), { status: 200 });
      if (text.includes("/v2/assertions/resolve")) return new Response(JSON.stringify({ assertion: assertionPayload ?? assertion() }), { status: 200 });
      return new Response(JSON.stringify(assertionPayload ?? { items: [assertion()], total: 1 }), { status: 200 });
    },
    ...overrides
  });
}

test("KSC assertion becomes an atomic fact with identity, lifecycle and eligibility", () => {
  const out = assertionToFact(assertion(), { scopeUri: scope, generation, relationRevision: 1, semanticCheckpoint: "sem-1", corpusCompleteness: "partial" });
  assert.equal(out.ok, true);
  const fact = out.fact;
  assert.equal(fact.id, "asrt-abc123");
  assert.equal(fact.nativeId, "F010");
  assert.equal(fact.statement, "vlm timeout: 300 秒。");
  assert.equal(fact.lifecycleStatus, "current");
  assert.equal(fact.eligibilityStatus, "eligible");
  assert.equal(fact.ksc.knowledgeKey, "kk:v1:configuration:vlm:timeout");
  assert.equal(fact.ksc.assertionRevision, "3");
  assert.equal(fact.ksc.registryGeneration, generation);
  assert.equal(fact.ksc.relationRevision, "1");
  assert.deepEqual(fact.ksc.lifecycle.validUntil, null);
  assert.equal(fact.conditions.some((c) => c.startsWith("platform=")), true);
  assert.deepEqual(fact.semantics.owner, "vlm");
  assert.equal(fact.semantics.attribute, "timeout");
});

test("KSC out-of-scope source is refused and never repaired", () => {
  const other = assertion({ source_facts: [{ ...assertion().source_facts[0], topic_uri: "viking://user/admin/memories/topics/other/state.md" }] });
  const out = assertionToFact(other, { scopeUri: scope });
  assert.equal(out.ok, false);
  assert.equal(out.reason, "scope_mismatch");
});

test("KSC conditional and ineligible states are preserved for the validity gate", () => {
  const conditional = assertionToFact(assertion({ eligibility: { status: "conditional" }, lifecycle_status: "unknown" }), { scopeUri: scope }).fact;
  assert.equal(conditional.eligibilityStatus, "conditional");
  assert.equal(conditional.eligibility, null);
  assert.equal(conditional.lifecycleStatus, "unknown");
  const ineligible = assertionToFact(assertion({ eligibility: { status: "ineligible" }, risk: { blocked_for_current: true } }), { scopeUri: scope }).fact;
  assert.equal(ineligible.eligibilityStatus, "ineligible");
  assert.equal(ineligible.eligibility, false);
  assert.equal(ineligible.riskOverlay.level, "block");
});

test("v2 search does not hide unknown or conditional assertions at retrieval", async () => {
  let seen = null;
  const c = client({ assertionPayload: { items: [assertion({ lifecycle_status: "unknown", eligibility: { status: "conditional" } })], total: 1 } });
  const original = c.request.bind(c);
  c.request = async (path, opts) => { seen = { path, query: opts?.query }; return original(path, opts); };
  const result = await c.searchFacts({ query: "vlm timeout", limit: 5 });
  assert.equal(result.facts.length, 1);
  assert.equal(seen.path, "/v2/assertions");
  assert.equal(seen.query.status, undefined);
  assert.equal(result.facts[0].apiGeneration, generation);
  assert.equal(result.facts[0].lifecycleStatus, "unknown");
  assert.equal(result.facts[0].eligibilityStatus, "conditional");
  assert.equal(result.apiVersion, FACT_API_V2_VERSION);
});

test("v2 historical search uses the same unfiltered assertion route", async () => {
  let seen = null;
  const c = client();
  const original = c.request.bind(c);
  c.request = async (path, opts) => { seen = { path, query: opts?.query }; return original(path, opts); };
  await c.searchFacts({ query: "旧版本 timeout", includeHistorical: true });
  assert.equal(seen.query.status, undefined);
});

test("v2 refuses a stale KSC snapshot", async () => {
  const c = client({ healthPayload: health({ snapshot_status: "stale" }) });
  await assert.rejects(() => c.searchFacts({ query: "x" }), (error) => error.details?.code === "fact_api_not_ready" && /snapshot_stale/.test(error.details?.reason));
});

test("v2 refuses a generation mismatch instead of mixing snapshots", async () => {
  const c = client({ overrides: { expectedGeneration: "gen-other" } });
  await assert.rejects(() => c.searchFacts({ query: "x" }), (error) => error.details?.code === "fact_api_generation_mismatch" && error.details?.actual === generation);
});

test("v2 health exposes relation revision and corpus completeness", async () => {
  const healthState = await client().ensureReady({ force: true });
  assert.equal(healthState.apiVersion, FACT_API_V2_VERSION);
  assert.equal(healthState.relationRevision, 1);
  assert.equal(healthState.corpusCompleteness, "partial");
  assert.equal(healthState.assertions, 10);
});

test("v2 health exposes the knowledge-validity capability set", async () => {
  const healthState = await client().ensureReady({ force: true });
  assert.deepEqual(healthState.capabilities, {
    assertionSearch: true, currentResolution: true, history: true, successor: true,
    eligibility: true, relations: true, risk: true, knowledgeValidity: true
  });
});

test("v2 is the client default; v1 remains an explicit compatibility path", () => {
  const c = new FactApiClient({ baseUrl: "http://127.0.0.1:1940", scopeUri: scope });
  assert.equal(c.apiVersion, "v2");
  const v1 = new FactApiClient({ baseUrl: "http://127.0.0.1:1940", scopeUri: scope, apiVersion: "v1" });
  assert.equal(v1.apiVersion, "v1");
});

test("v1 records without lifecycle stay unknown and do not claim validity", () => {
  const converted = factFromApiRecord({
    topic_uri: topic, local_fact_id: "F011", statement: "vlm timeout: 300 秒。",
    evidence_level: "配置", source_status: "fresh"
  }, { scopeUri: scope, requireFresh: true });
  assert.equal(converted.ok, true);
  assert.equal(converted.fact.lifecycleStatus, "unknown");
  assert.equal(converted.fact.eligibility, null);
  assert.equal(converted.fact.eligibilityStatus, null);
  assert.equal(converted.fact.riskOverlay, null);
  assert.equal(converted.fact.riskRevision, null);
});

test("v2 rejects facts from a newer generation than the cached health", async () => {
  const c = client({ assertionPayload: { items: [assertion()], total: 1, registry_generation: "gen-newer", snapshot_status: "current" } });
  await assert.rejects(() => c.searchFacts({ query: "vlm timeout" }), (error) =>
    error.details?.code === "fact_api_generation_changed" &&
    error.details?.expected === generation &&
    error.details?.actual === "gen-newer");
});

test("v2 rejects a response whose snapshot is no longer current", async () => {
  const c = client({ assertionPayload: { items: [assertion()], total: 1, registry_generation: generation, snapshot_status: "stale" } });
  await assert.rejects(() => c.searchFacts({ query: "vlm timeout" }), (error) =>
    error.details?.code === "fact_api_not_ready" && /snapshot_stale/.test(error.details?.reason));
});

test("v2 binds converted facts to the response generation, not just the cached health", () => {
  const c = new FactApiClient({ baseUrl: "http://127.0.0.1:1940", scopeUri: scope, apiKey: "k-test", apiVersion: "v2", expectedGeneration: generation });
  assert.throws(() => c.toFactsV2({ items: [assertion()], registry_generation: "gen-other", snapshot_status: "current" }),
    (error) => error.details?.code === "fact_api_generation_mismatch" && error.details?.actual === "gen-other");
});
