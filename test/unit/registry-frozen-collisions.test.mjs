import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { FactRegistry } from "../../core/facts/registry.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const frozen = JSON.parse(fs.readFileSync(path.join(here, "../../eval/frozen/hybrid-cases-20261130.json"), "utf8"));

function allFacts() {
  const seen = new Set();
  const out = [];
  const visit = (value) => {
    if (!value || typeof value !== "object") return;
    if (Array.isArray(value)) { for (const item of value) visit(item); return; }
    if (value.id && value.statement && value.nativeId) {
      const key = [value.id, value.revision, value.statement, value.sourceUri].join("|");
      if (!seen.has(key)) { seen.add(key); out.push(value); }
    }
    for (const child of Object.values(value)) visit(child);
  };
  visit(frozen);
  return out;
}

function normalize(fact) {
  return {
    ...fact,
    scopeUri: fact.scopeUri ?? frozen.scopeUri,
    revision: fact.revision ?? "r1",
    sourceUri: fact.sourceUri ?? "viking://user/admin/memories/topics/openviking/frozen.md"
  };
}

test("the real same-source native-id collision in the frozen dataset is refused", () => {
  const facts = allFacts().map(normalize);
  const groups = new Map();
  for (const fact of facts) {
    const key = fact.sourceUri + "#" + fact.nativeId;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(fact);
  }
  const collisions = [...groups.entries()].filter(([, rows]) => new Set(rows.map((f) => f.statement)).size > 1);
  assert.ok(collisions.length > 0, "the frozen dataset contains a real same-source native-id collision");
  for (const [key, rows] of collisions) {
    const registry = new FactRegistry({ scopeUri: frozen.scopeUri });
    const first = rows[0];
    const second = rows.find((f) => f.statement !== first.statement);
    assert.equal(registry.upsert(first).ok, true, key + " first insert");
    const result = registry.upsert(second);
    assert.equal(result.ok, false, key + " second insert must not overwrite");
    assert.match(result.code, /^same_(native_id|id)_different_assertion$/);
    assert.equal(registry.size, 1);
    assert.equal(registry.get(first.id).statement, first.statement);
  }
});

test("the frozen F046 record is one proposition at two revisions, not an identity collision", () => {
  const rows = allFacts().map(normalize).filter((f) => f.nativeId === "F046" && f.id === "Fcf1685def1");
  const revisions = new Set(rows.map((f) => f.revision));
  assert.ok(revisions.size >= 2, "need the same fact id at two revisions");
  const statements = new Set(rows.map((f) => f.statement));
  assert.equal(statements.size, 1, "F046 keeps one statement across the observed revisions");
  const registry = new FactRegistry({ scopeUri: frozen.scopeUri });
  assert.equal(registry.upsert(rows[0]).ok, true);
  const latest = rows.find((f) => f !== rows[0]);
  const result = registry.upsert(latest);
  assert.equal(result.ok, true);
  assert.equal(result.status, "revision_only");
  assert.equal(registry.size, 1);
  assert.equal(registry.get(rows[0].id).revision, latest.revision);
});

test("F058/F059 reuse across different topic documents is not mistaken for a collision", () => {
  const facts = allFacts().map(normalize);
  for (const nativeId of ["F058", "F059"]) {
    const rows = facts.filter((f) => f.nativeId === nativeId);
    const bySource = new Map();
    for (const row of rows) if (!bySource.has(row.sourceUri)) bySource.set(row.sourceUri, row);
    const distinct = [...bySource.values()];
    assert.ok(distinct.length >= 2, nativeId + " appears in more than one source document");
    const registry = new FactRegistry({ scopeUri: frozen.scopeUri });
    for (const fact of distinct) {
      const result = registry.upsert(fact);
      assert.equal(result.ok, true, nativeId + " " + fact.sourceUri + " " + result.code);
    }
    assert.equal(registry.size, distinct.length);
  }
});
