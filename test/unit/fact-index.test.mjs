import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FactRegistry } from "../../core/facts/registry.mjs";
import { FactIndex, tokenize } from "../../core/retrieval/fact-index.mjs";
import { makeFact } from "../helpers.mjs";

const scope = "viking://user/admin/memories/topics/test-project/";
const f1 = makeFact({ id: "F101", statement: "烧录需要串口 COM15。", entities: ["COM15"], docRevision: "d1" });
const f2 = makeFact({ id: "F102", statement: "烧录失败原因是串口未释放。", entities: ["COM15"], docRevision: "d1" });
const f3 = makeFact({ id: "F103", statement: "编译使用 scons 构建。", entities: ["scons"], docRevision: "d1" });

test("registry refuses facts outside the project scope", () => {
  const r = new FactRegistry({ scopeUri: scope });
  const bad = makeFact({ id: "F900", scopeUri: "viking://user/admin/memories/topics/other/" });
  const out = r.upsert(bad);
  assert.equal(out.ok, false);
  assert.equal(out.reason, "scope_mismatch");
});

test("registry rejects a changed statement at the same revision", () => {
  const r = new FactRegistry({ scopeUri: scope });
  assert.equal(r.upsert(f1).status, "inserted");
  const conflict = r.upsert({ ...f1, statement: "烧录需要串口 COM16。" });
  assert.equal(conflict.ok, false);
  assert.equal(conflict.reason, "revision_mismatch");
  assert.equal(r.size, 1);
});

test("registry treats a revision-only document update as freshness, not knowledge change", () => {
  const r = new FactRegistry({ scopeUri: scope });
  r.upsert(f1);
  const out = r.upsert({ ...f1, revision: "r2", docRevision: "d2" });
  assert.equal(out.status, "revision_only");
  assert.equal(r.get("F101").revision, "r2");
});

test("BM25 index returns a technical identifier and supports deletion sync", async () => {
  const idx = new FactIndex({ scopeUri: scope });
  idx.upsert([f1, f2, f3]);
  const hit = await idx.search({ query: "COM15 串口", mode: "bm25", limit: 3 });
  assert.equal(hit.facts[0].id, "F101");
  idx.sync([f1, f3]);
  assert.equal(idx.size, 2);
  assert.equal(idx.registry.get("F102"), null);
});

test("hybrid fuses dense and sparse branches with RRF", async () => {
  const embedder = {
    async embed(texts) { return texts.map((t) => t.includes("COM15") ? [1, 0] : [0, 1]); },
    async embedOne(text) { return text.includes("COM15") ? [1, 0] : [0, 1]; }
  };
  const idx = new FactIndex({ scopeUri: scope, embedder });
  idx.upsert([f1, f2, f3]);
  const vectors = await idx.ensureVectors();
  assert.equal(vectors.ok, true);
  const hit = await idx.search({ query: "COM15", mode: "hybrid", limit: 2 });
  assert.equal(hit.facts[0].id, "F101");
  assert.ok(hit.rows[0].components.dense || hit.rows[0].components.bm25);
});

test("load re-derives entities so parser fixes apply without a rebuild", () => {
  const dir = mkdtempSync(join(tmpdir(), "fact-index-load-"));
  try {
    const path = join(dir, "index.json");
    const idx = new FactIndex({ scopeUri: scope });
    idx.upsert([{ ...f1, entities: ["stale-entity"] }]);
    idx.save(path);
    const loaded = new FactIndex({ scopeUri: scope });
    loaded.load(path);
    const fact = loaded.registry.get(f1.id);
    assert.ok(fact.entities.includes("COM15"));
    assert.ok(!fact.entities.includes("stale-entity"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("load re-derives assertion typing so stale index metadata cannot block a fact", () => {
  const dir = mkdtempSync(join(tmpdir(), "fact-index-assertion-"));
  try {
    const path = join(dir, "index.json");
    const idx = new FactIndex({ scopeUri: scope });
    idx.upsert([{ ...f1, assertionType: "comment" }]);
    idx.save(path);
    const loaded = new FactIndex({ scopeUri: scope });
    loaded.load(path);
    assert.equal(loaded.registry.get(f1.id).assertionType, "assertion");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("read-back verifies the statement in the authoritative document", async () => {
  const idx = new FactIndex({ scopeUri: scope });
  idx.upsert([f1]);
  const ok = await idx.verify(f1, { read: async () => ({ text: "- F101 烧录需要串口 COM15。", docRevision: "d1" }) });
  assert.equal(ok.ok, true);
  const stale = await idx.verify(f1, { read: async () => ({ text: "其他内容", docRevision: "d2" }) });
  assert.equal(stale.ok, false);
});

test("index snapshots round-trip facts and vectors", async () => {
  const embedder = { async embed(texts) { return texts.map(() => [1, 0]); }, async embedOne() { return [1, 0]; } };
  const idx = new FactIndex({ scopeUri: scope, embedder });
  idx.upsert([f1]);
  await idx.ensureVectors();
  const dir = mkdtempSync(join(tmpdir(), "reflex-index-"));
  const file = join(dir, "index.json");
  try {
    idx.save(file);
    const loaded = new FactIndex({ scopeUri: scope, embedder });
    const out = loaded.load(file);
    assert.equal(out.facts, 1);
    assert.equal(out.vectors, 1);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("tokenizer keeps identifiers and CJK bigrams", () => {
  const t = tokenize("max_concurrent 默认是 4");
  assert.ok(t.includes("max_concurrent"));
  assert.ok(t.includes("max"));
  assert.ok(t.includes("默认"));
});
