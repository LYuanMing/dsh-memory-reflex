import test from "node:test";
import assert from "node:assert/strict";
import { FactRegistry } from "../../core/facts/registry.mjs";
import { makeFact } from "../helpers.mjs";

const scope = "viking://user/admin/memories/topics/test-project/";
const f = (overrides = {}) => makeFact({ scopeUri: scope, ...overrides });

test("same id and revision with a different statement is a conflict, not an overwrite", () => {
  const r = new FactRegistry({ scopeUri: scope });
  assert.equal(r.upsert(f()).status, "inserted");
  const out = r.upsert(f({ statement: "固件 v1.5 需要串口 COM16。" }));
  assert.equal(out.ok, false);
  assert.equal(out.reason, "revision_mismatch");
  assert.equal(r.get("F001").statement, "固件 v1.4 需要串口 COM15。");
  assert.equal(r.conflicts.at(-1).code, "same_revision_different_assertion");
});

test("a bare revision bump with a different proposition is not a legal update", () => {
  const r = new FactRegistry({ scopeUri: scope });
  r.upsert(f());
  const out = r.upsert(f({ revision: "r2", statement: "固件 v1.5 需要串口 COM16。" }));
  assert.equal(out.ok, false);
  assert.equal(out.reason, "identity_conflict");
  assert.equal(r.get("F001").statement, "固件 v1.4 需要串口 COM15。");
  assert.equal(r.conflicts.at(-1).code, "same_id_different_assertion");
});

test("same statement but different conditions is a distinct assertion variant, not a merge", () => {
  const r = new FactRegistry({ scopeUri: scope });
  r.upsert(f({ conditions: ["仅在 VLM 启用时"] }));
  const out = r.upsert(f({ revision: "r2", conditions: ["仅在 VLM 关闭时"] }));
  assert.equal(out.ok, false);
  assert.equal(out.reason, "identity_conflict");
  assert.deepEqual(r.get("F001").conditions, ["仅在 VLM 启用时"]);
  assert.equal(r.conflicts.at(-1).conditionsChanged, true);
});

test("generation numbers compare numerically, not lexicographically", () => {
  const r = new FactRegistry({ scopeUri: scope });
  r.upsert(f({ apiGeneration: "gen-9", revision: "r1" }));
  const newer = r.upsert(f({ apiGeneration: "gen-10", revision: "r2", statement: "固件 v1.5 需要串口 COM16。" }));
  assert.equal(newer.ok, false);
  assert.equal(newer.conflict.code, "generation_boundary_conflict");
  const r2 = new FactRegistry({ scopeUri: scope });
  r2.upsert(f({ apiGeneration: "gen-10", revision: "r2" }));
  const older = r2.upsert(f({ apiGeneration: "gen-9", revision: "r1", statement: "固件 v1.5 需要串口 COM16。" }));
  assert.equal(older.ok, false);
  assert.equal(older.reason, "stale_generation");
  assert.equal(older.code, "late_older_generation");
});

test("date generations are ordered by date, not by their day suffix", () => {
  const r = new FactRegistry({ scopeUri: scope });
  r.upsert(f({ apiGeneration: "2026-12-10", revision: "r1" }));
  const older = r.upsert(f({ apiGeneration: "2026-12-06", revision: "r2", statement: "固件 v1.5 需要串口 COM16。" }));
  assert.equal(older.ok, false);
  assert.equal(older.reason, "stale_generation");
  const newer = r.upsert(f({ apiGeneration: "2026-12-11", revision: "r3", statement: "固件 v1.6 需要串口 COM17。" }));
  assert.equal(newer.ok, false);
  assert.equal(newer.reason, "identity_conflict");
});

test("an older revision arriving late cannot replace a newer one", () => {
  const r = new FactRegistry({ scopeUri: scope });
  r.upsert(f({ revision: "r3", statement: "固件 v1.6 需要串口 COM17。" }));
  const out = r.upsert(f({ revision: "r1", statement: "固件 v1.4 需要串口 COM15。" }));
  assert.equal(out.ok, false);
  assert.equal(out.reason, "stale_revision");
  assert.equal(r.get("F001").statement, "固件 v1.6 需要串口 COM17。");
});

test("only an explicit predecessor declaration permits replacement", () => {
  const r = new FactRegistry({ scopeUri: scope });
  const first = f({ revision: "r1" });
  r.upsert(first);
  const out = r.upsert(f({ revision: "r2", statement: "固件 v1.5 需要串口 COM16。", supersedesRevision: "r1" }));
  assert.equal(out.ok, true);
  assert.equal(out.status, "updated_contract");
  assert.equal(r.get("F001").statement, "固件 v1.5 需要串口 COM16。");
  assert.deepEqual(r.get("F001").lineage, ["r1"]);
});

test("one factUid may legally carry several assertion children", () => {
  const r = new FactRegistry({ scopeUri: scope });
  r.upsert(f({ factUid: "uid-1", assertionId: "a-1" }));
  const out = r.upsert(f({
    id: "F999", factUid: "uid-1", assertionId: "a-2", nativeId: "F999",
    statement: "固件 v1.5 需要串口 COM16。"
  }));
  assert.equal(out.ok, true);
  assert.equal(r.size, 2);
  assert.equal(r.childrenOfFactUid("uid-1").length, 2);
  assert.ok(r.identityNotes.some((n) => n.reason === "fact_uid_has_multiple_assertions"));
});

test("the same authoritative assertionId may not silently denote another proposition", () => {
  const r = new FactRegistry({ scopeUri: scope });
  r.upsert(f({ factUid: "uid-1", assertionId: "a-1" }));
  const out = r.upsert(f({
    id: "F999", factUid: "uid-1", assertionId: "a-1", nativeId: "F999",
    statement: "固件 v1.5 需要串口 COM16。"
  }));
  assert.equal(out.ok, false);
  assert.equal(out.conflict.code, "assertion_id_different_assertion");
  assert.equal(r.size, 1);
});

test("a source/native id reused for a legitimate child assertion is recorded, not rejected", () => {
  const r = new FactRegistry({ scopeUri: scope });
  r.upsert(f({ nativeId: "F001", assertionId: "a-1" }));
  const out = r.upsert(f({
    id: "Fchild", nativeId: "F001", assertionId: "a-2", factUid: null, revision: "r9",
    statement: "固件 v1.5 需要串口 COM16。"
  }));
  assert.equal(out.ok, true);
  assert.equal(r.byUri("viking://user/admin/memories/topics/test-project/device.md").filter((x) => x.nativeId === "F001").length, 2);
  assert.ok(r.identityNotes.some((n) => n.reason === "same_native_id_multiple_assertions"));
});

test("different ids carrying the same proposition are not silently collapsed", () => {
  const r = new FactRegistry({ scopeUri: scope });
  assert.equal(r.upsert(f()).status, "inserted");
  const out = r.upsert(f({ id: "Fother", nativeId: "Fother" }));
  assert.equal(out.ok, true);
  assert.equal(r.size, 2);
});

test("new evidence on the same proposition updates the record instead of being dropped", () => {
  const r = new FactRegistry({ scopeUri: scope });
  r.upsert(f({ evidenceLevel: "unverified", evidenceStatus: "unverified", tags: ["未独立核验"] }));
  const out = r.upsert(f({ evidenceLevel: "verified", evidenceStatus: "verified", tags: ["已验证"] }));
  assert.equal(out.ok, true);
  assert.equal(out.status, "evidence_only");
  assert.equal(r.get("F001").evidenceLevel, "verified");
  assert.deepEqual(r.get("F001").tags, ["已验证"]);
  assert.equal(r.get("F001").revision, "r1");
});

test("evidence attached to a revision bump is merged, not lost", () => {
  const r = new FactRegistry({ scopeUri: scope });
  r.upsert(f());
  const out = r.upsert(f({ revision: "r2", evidenceLevel: "reported", evidenceStatus: "reported", tags: ["用户报告"] }));
  assert.equal(out.ok, true);
  assert.equal(out.status, "revision_only");
  assert.equal(r.get("F001").revision, "r2");
  assert.equal(r.get("F001").evidenceLevel, "reported");
  assert.deepEqual(r.get("F001").tags, ["用户报告"]);
});

test("the same statement under different conditions can coexist as distinct assertions", () => {
  const r = new FactRegistry({ scopeUri: scope });
  assert.equal(r.upsert(f({ id: "FvlmOn", nativeId: "FvlmOn", conditions: ["仅在 VLM 启用时"] })).ok, true);
  const out = r.upsert(f({ id: "FvlmOff", nativeId: "FvlmOff", conditions: ["仅在 VLM 关闭时"] }));
  assert.equal(out.ok, true);
  assert.equal(r.size, 2);
  assert.deepEqual(r.get("FvlmOn").conditions, ["仅在 VLM 启用时"]);
  assert.deepEqual(r.get("FvlmOff").conditions, ["仅在 VLM 关闭时"]);
});

test("a late fact from an older registry generation cannot overwrite a newer one", () => {
  const r = new FactRegistry({ scopeUri: scope });
  r.upsert(f({ revision: "r9", apiGeneration: "g2", statement: "固件 v1.6 需要串口 COM17。" }));
  const out = r.upsert(f({ revision: "r10", apiGeneration: "g1", statement: "固件 v1.4 需要串口 COM15。" }));
  assert.equal(out.ok, false);
  assert.equal(out.reason, "stale_generation");
  assert.equal(r.get("F001").statement, "固件 v1.6 需要串口 COM17。");
  assert.equal(r.get("F001").apiGeneration, "g2");
});

test("a newer registry generation with a different assertion requires a registry reset", () => {
  const r = new FactRegistry({ scopeUri: scope });
  r.upsert(f({ revision: "r1", apiGeneration: "g1" }));
  const out = r.upsert(f({ revision: "r2", apiGeneration: "g2", statement: "固件 v1.5 需要串口 COM16。" }));
  assert.equal(out.ok, false);
  assert.equal(out.reason, "identity_conflict");
  assert.equal(out.code, "generation_boundary_conflict");
  assert.equal(r.get("F001").statement, "固件 v1.4 需要串口 COM15。");
});
