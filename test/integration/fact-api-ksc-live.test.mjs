import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { FactApiClient } from "../../core/retrieval/fact-api.mjs";
import { kscFromFact, validateKscRecord } from "../../core/ksc/contract.mjs";

const LIVE = process.env.FACT_API_KSC_LIVE === "1";
const BASE_URL = process.env.FACT_API_KSC_BASE_URL || process.env.FACT_API_BASE_URL || "http://127.0.0.1:1945";
const scope = "viking://user/admin/memories/topics/openviking/";

function keyFromEnv() {
  if (process.env.FACT_API_KSC_KEY) return process.env.FACT_API_KSC_KEY;
  if (process.env.FACT_API_KEY) return process.env.FACT_API_KEY;
  const file = process.env.FACT_API_KEY_FILE;
  if (!file) return "";
  const parsed = JSON.parse(readFileSync(file, "utf8"));
  return parsed?.tokens?.[0]?.token ?? "";
}

test("live Fact API exposes the Memory Ops semantics projection", { skip: !LIVE }, async () => {
  const client = new FactApiClient({ baseUrl: BASE_URL, scopeUri: scope, apiKey: keyFromEnv(), timeoutMs: 5000 });
  const result = await client.searchFacts({ query: "max_concurrent", limit: 8 });
  assert.ok(result.facts.length > 0);
  const withSemantics = result.facts.find((f) => f.semantics && f.semantics.attribute);
  assert.ok(withSemantics, "expected at least one fact with semantics.attribute");
  assert.equal(typeof withSemantics.semantics.attribute, "string");
  assert.ok(Array.isArray(withSemantics.semantics.owners));
  assert.ok(withSemantics.semantics.knownFields || withSemantics.semantics.known_fields);
  const ksc = kscFromFact(withSemantics);
  assert.ok(["fact-api-v2", "fact-api-projection"].includes(ksc.source));
  assert.equal(ksc.registryGeneration, client.lastHealth.generation);
  assert.equal(validateKscRecord(ksc).ok, true);
});

test("live Fact API resolution keeps identity separate from local F numbers", { skip: !LIVE }, async () => {
  const client = new FactApiClient({ baseUrl: BASE_URL, scopeUri: scope, apiKey: keyFromEnv(), timeoutMs: 5000 });
  const result = await client.searchFacts({ query: "max_concurrent", limit: 3 });
  const first = result.facts[0];
  const resolved = await client.resolve(first.sourceUri, first.nativeId);
  assert.ok(resolved.facts.some((f) => f.factUid === first.factUid));
});
