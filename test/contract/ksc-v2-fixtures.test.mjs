import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { FactApiClient, FACT_API_V2_VERSION } from "../../core/retrieval/fact-api.mjs";

const fixture = JSON.parse(readFileSync(new URL("../fixtures/ksc-v2/responses.json", import.meta.url), "utf8"));
const scope = "viking://user/admin/memories/topics/fixture/";

function fixtureClient() {
  const calls = [];
  const fetchImpl = async (url) => {
    const path = new URL(url).pathname;
    calls.push(path);
    let body;
    if (path === "/v2/health") body = fixture.health;
    else if (path === "/v2/assertions") body = fixture.assertions;
    else if (path === "/v2/assertions/asrt-fixture-001") body = { assertion: fixture.assertion };
    else if (path === "/v2/assertions/current") body = fixture.current;
    else if (path === "/v2/assertions/history") body = fixture.history;
    else if (path === "/v2/assertions/relations") body = fixture.relations;
    else if (path === "/v2/assertions/risk") body = fixture.risk;
    else if (path === "/v2/eligibility") body = fixture.eligibility;
    else return { ok: false, status: 404, text: async () => "not found" };
    return { ok: true, status: 200, text: async () => JSON.stringify(body) };
  };
  const client = new FactApiClient({
    baseUrl: "http://127.0.0.1:9",
    apiKey: "fixture-key",
    apiVersion: "v2",
    scopeUri: scope,
    fetchImpl,
    timeoutMs: 1000,
    healthTtlMs: 60_000
  });
  return { client, calls };
}

test("fixture v2 health is validated, current and cached", async () => {
  const { client, calls } = fixtureClient();
  const health = await client.ensureReady();
  assert.equal(health.apiVersion, FACT_API_V2_VERSION);
  assert.equal(health.generation, "gen-fixture-001");
  assert.equal(health.snapshotStatus, "current");
  assert.equal(health.relationRevision, 7);
  assert.equal(health.riskRevision, null);
  assert.equal(health.capabilities.successor, true);
  await client.ensureReady();
  assert.equal(calls.filter((p) => p === "/v2/health").length, 1);
});

test("fixture v2 assertion search preserves lifecycle, eligibility and risk revision", async () => {
  const { client } = fixtureClient();
  const result = await client.searchFacts({ query: "max_concurrent", limit: 5 });
  assert.equal(result.facts.length, 1);
  const fact = result.facts[0];
  assert.equal(fact.id, "asrt-fixture-001");
  assert.equal(fact.lifecycleStatus, "current");
  assert.equal(fact.eligibilityStatus, "eligible");
  assert.equal(fact.riskRevision, "3");
  assert.equal(fact.ksc.knowledgeKey, "kk:v1:configuration:fixture:max_concurrent");
  assert.equal(fact.ksc.registryGeneration, "gen-fixture-001");
  assert.equal(fact.origin, "fact-api");
});

test("fixture v2 history, current, relations, risk and eligibility routes", async () => {
  const { client } = fixtureClient();
  const history = await client.assertionHistory("asrt-fixture-001");
  assert.equal(history.revisions.length, 2);
  assert.equal(history.revisions[0].lifecycle_status, "superseded");
  const current = await client.assertionCurrent("kk:v1:configuration:fixture:max_concurrent");
  assert.equal(current.items.length, 1);
  const relations = await client.assertionRelations("asrt-fixture-001");
  assert.equal(relations.edges[0].type, "SUPERSEDE");
  const risk = await client.assertionRisk("asrt-fixture-001");
  assert.equal(risk.blocked_for_current, true);
  const eligibility = await client.assertionEligibility("asrt-fixture-001");
  assert.equal(eligibility.status, "ineligible");
});

test("fixture v2 successor resolution handles null and explicit successor", async () => {
  const { client, calls } = fixtureClient();
  assert.equal(await client.successorFor(null), null);
  assert.equal(calls.filter((p) => p.startsWith("/v2/assertions/asrt-")).length, 0);
  const successor = await client.successorFor({ successor: { assertion_id: "asrt-fixture-001" } });
  assert.equal(successor?.id, "asrt-fixture-001");
  assert.equal(calls.filter((p) => p === "/v2/assertions/asrt-fixture-001").length, 1);
});

test("fixture v2 conditional eligibility is not flattened to a boolean", async () => {
  const { client } = fixtureClient();
  const current = await client.assertionCurrent("kk:v1:configuration:fixture:max_concurrent");
  const fact = (await client.toFactsV2(current, { scopeUri: scope })).facts[0];
  assert.equal(fact.eligibilityStatus, "conditional");
  assert.equal(fact.eligibility, null);
  assert.equal(fact.ksc.eligibilityStatus, "conditional");
  assert.equal(fact.ksc.lifecycle.status, "current");
});
