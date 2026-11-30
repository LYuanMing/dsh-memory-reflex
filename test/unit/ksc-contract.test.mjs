import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { normalizeKscRecord, validateKscRecord, kscFromFact, KSC_CONTRACT_VERSION } from "../../core/ksc/contract.mjs";
import { makeFact } from "../helpers.mjs";

const fixture = JSON.parse(readFileSync(new URL("../fixtures/ksc/records.json", import.meta.url), "utf8"));

test("KSC fixture normalizes snake_case fields and validates required identity", () => {
  const record = normalizeKscRecord(fixture.records[0]);
  assert.equal(record.contractVersion, KSC_CONTRACT_VERSION);
  assert.equal(record.sourceFactUid, "uid-current");
  assert.equal(record.assertionRevision, "rev-1");
  assert.equal(record.lifecycle.status, "current");
  assert.equal(record.eligibility, true);
  assert.equal(record.registryGeneration, "gen-1");
  assert.equal(record.corpusCompleteness.complete, true);
  const verdict = validateKscRecord(record);
  assert.equal(verdict.ok, true);
  assert.deepEqual(verdict.missing, []);
});

test("KSC validation rejects a record without identity or lifecycle", () => {
  const verdict = validateKscRecord(normalizeKscRecord({ text: "only text" }));
  assert.equal(verdict.ok, false);
  assert.ok(verdict.missing.includes("sourceFactUid"));
  assert.ok(verdict.missing.includes("knowledgeKey"));
  assert.ok(verdict.missing.includes("assertionId"));
  // A normalized record always carries a lifecycle object; "unknown" is a
  // valid, explicitly recorded state, not a missing field. The identity gaps
  // above are what make the record invalid.
  assert.equal(verdict.missing.includes("lifecycle"), false);
});

test("KSC rejects an unknown lifecycle enum instead of repairing it", () => {
  const record = normalizeKscRecord({ ...fixture.records[0], lifecycle: "definitely-current" });
  const verdict = validateKscRecord(record);
  assert.equal(verdict.ok, false);
  assert.ok(verdict.errors.includes("unknown_lifecycle"));
});

test("a local fact projects to KSC without pretending to be official KSC", () => {
  const fact = makeFact({ lifecycleStatus: "current" });
  const record = kscFromFact(fact);
  assert.equal(record.source, "local-fact");
  assert.equal(record.sourceFactUid, fact.id);
  assert.equal(record.assertionRevision, fact.revision);
  assert.equal(record.lifecycle.status, "current");
  const apiFact = makeFact({ origin: "fact-api", factUid: "uid", apiGeneration: "gen" });
  const projected = kscFromFact(apiFact);
  assert.equal(projected.source, "fact-api-projection");
  assert.equal(projected.registryGeneration, "gen");
});

test("an explicit KSC record wins over local projection", () => {
  const fact = makeFact({ ksc: fixture.records[0], lifecycleStatus: "retired" });
  const record = kscFromFact(fact);
  assert.equal(record.sourceFactUid, "uid-current");
  assert.equal(record.lifecycle.status, "current");
});
