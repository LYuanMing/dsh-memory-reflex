/**
 * P3 Knowledge Identity / Version closure.
 *
 * Replays the registry contract on synthetic edge cases and inspects the frozen
 * hybrid dataset for real collisions. It never writes to OpenViking or to the
 * production registry.
 */
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { FactRegistry } from "../core/facts/registry.mjs";
import { makeFact } from "../test/helpers.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "..");
const scope = "viking://user/admin/memories/topics/test-project/";
const f = (over = {}) => makeFact({ scopeUri: scope, ...over });
const cases = [];
function check(name, fn, expect) {
  const r = new FactRegistry({ scopeUri: scope });
  const got = fn(r);
  const pass = Object.entries(expect).every(([k, v]) => got[k] === v);
  cases.push({ name, pass, expected: expect, got, size: r.size, kept: r.all().map((x) => ({ id: x.id, revision: x.revision, statement: x.statement, conditions: x.conditions, lineage: x.lineage ?? null })), conflicts: r.conflicts });
}

check("same id+revision, different statement", (r) => { r.upsert(f()); const o = r.upsert(f({ statement: "固件 v1.5 需要串口 COM16。" })); return { ok: o.ok, reason: o.reason, code: r.conflicts.at(-1)?.code }; }, { ok: false, reason: "revision_mismatch", code: "same_revision_different_assertion" });
check("bare revision bump, different proposition", (r) => { r.upsert(f()); const o = r.upsert(f({ revision: "r2", statement: "固件 v1.5 需要串口 COM16。" })); return { ok: o.ok, reason: o.reason, code: r.conflicts.at(-1)?.code }; }, { ok: false, reason: "identity_conflict", code: "same_id_different_assertion" });
check("same assertion, revision bump", (r) => { r.upsert(f()); const o = r.upsert(f({ revision: "r2" })); return { ok: o.ok, status: o.status, revision: r.get("F001").revision }; }, { ok: true, status: "revision_only", revision: "r2" });
check("same assertion+revision, new evidence", (r) => { r.upsert(f({ evidenceLevel: "unverified", evidenceStatus: "unverified", tags: ["未独立核验"] })); const o = r.upsert(f({ evidenceLevel: "verified", evidenceStatus: "verified", tags: ["已验证"] })); return { ok: o.ok, status: o.status, evidence: r.get("F001").evidenceLevel }; }, { ok: true, status: "evidence_only", evidence: "verified" });
check("explicit predecessor permits replacement", (r) => { r.upsert(f()); const o = r.upsert(f({ revision: "r2", statement: "固件 v1.5 需要串口 COM16。", supersedesRevision: "r1" })); return { ok: o.ok, status: o.status, lineage: r.get("F001").lineage?.[0] }; }, { ok: true, status: "updated_contract", lineage: "r1" });
check("late older revision", (r) => { r.upsert(f({ revision: "r3", statement: "固件 v1.6 需要串口 COM17。" })); const o = r.upsert(f({ revision: "r1", statement: "固件 v1.4 需要串口 COM15。" })); return { ok: o.ok, reason: o.reason }; }, { ok: false, reason: "stale_revision" });
check("late older source order", (r) => { r.upsert(f({ sourceOrder: 9 })); const o = r.upsert(f({ revision: "r2", sourceOrder: 1, statement: "固件 v1.5 需要串口 COM16。" })); return { ok: o.ok, reason: o.reason }; }, { ok: false, reason: "stale_revision" });
check("late older registry generation", (r) => { r.upsert(f({ revision: "r9", apiGeneration: "g2", statement: "固件 v1.6 需要串口 COM17。" })); const o = r.upsert(f({ revision: "r10", apiGeneration: "g1", statement: "固件 v1.4 需要串口 COM15。" })); return { ok: o.ok, reason: o.reason }; }, { ok: false, reason: "stale_generation" });
check("new generation, different assertion", (r) => { r.upsert(f({ apiGeneration: "g1" })); const o = r.upsert(f({ revision: "r2", apiGeneration: "g2", statement: "固件 v1.5 需要串口 COM16。" })); return { ok: o.ok, reason: o.reason, code: o.code }; }, { ok: false, reason: "identity_conflict", code: "generation_boundary_conflict" });
check("same factUid, different assertion", (r) => { r.upsert(f({ factUid: "uid-1" })); const o = r.upsert(f({ id: "F999", nativeId: "F999", factUid: "uid-1", statement: "固件 v1.5 需要串口 COM16。" })); return { ok: o.ok, reason: o.reason, code: o.code }; }, { ok: false, reason: "identity_conflict", code: "same_fact_uid_different_assertion" });
check("same source+nativeId, different assertion", (r) => { r.upsert(f({ nativeId: "F001" })); const o = r.upsert(f({ id: "Fcollision", nativeId: "F001", factUid: null, revision: "r9", statement: "固件 v1.5 需要串口 COM16。" })); return { ok: o.ok, reason: o.reason, code: o.code }; }, { ok: false, reason: "identity_conflict", code: "same_native_id_different_assertion" });
check("same statement, different conditions, different ids", (r) => { r.upsert(f({ id: "Fon", nativeId: "Fon", conditions: ["仅在 VLM 启用时"] })); const o = r.upsert(f({ id: "Foff", nativeId: "Foff", conditions: ["仅在 VLM 关闭时"] })); return { ok: o.ok, size: r.size }; }, { ok: true, size: 2 });

const frozen = JSON.parse(fs.readFileSync(path.join(repo, "eval/frozen/hybrid-cases-20261130.json"), "utf8"));
function allFacts() {
  const seen = new Set(); const out = [];
  const visit = (value) => {
    if (!value || typeof value !== "object") return;
    if (Array.isArray(value)) { value.forEach(visit); return; }
    if (value.id && value.statement && value.nativeId) {
      const key = [value.id, value.revision, value.statement, value.sourceUri].join("|");
      if (!seen.has(key)) { seen.add(key); out.push(value); }
    }
    Object.values(value).forEach(visit);
  };
  visit(frozen); return out;
}
const frozenFacts = allFacts();
const collapsed = frozenFacts.map((x) => ({ ...x, scopeUri: x.scopeUri ?? frozen.scopeUri, revision: x.revision ?? "r1", sourceUri: x.sourceUri ?? "viking://user/admin/memories/topics/openviking/frozen.md" }));
const groups = new Map();
for (const fact of collapsed) {
  const key = fact.sourceUri + "#" + fact.nativeId;
  if (!groups.has(key)) groups.set(key, []);
  groups.get(key).push(fact);
}
const collisions = [...groups.entries()].filter(([, rows]) => new Set(rows.map((x) => x.statement)).size > 1);
const f046 = collapsed.filter((x) => x.nativeId === "F046" && x.id === "Fcf1685def1");
const f058 = collapsed.filter((x) => x.nativeId === "F058");
const f059 = collapsed.filter((x) => x.nativeId === "F059");
const frozenChecks = [
  { name: "real same-source native-id collision exists", pass: collisions.length > 0, count: collisions.length, keys: collisions.map(([k]) => k) },
  { name: "collision is refused and the first statement is kept", pass: collisions.every(([, rows]) => { const r = new FactRegistry({ scopeUri: frozen.scopeUri }); r.upsert(rows[0]); const o = r.upsert(rows.find((x) => x.statement !== rows[0].statement)); return !o.ok && /^same_(native_id|id)_different_assertion$/.test(o.code) && r.size === 1; }) },
  { name: "F046 is one proposition at multiple revisions", pass: new Set(f046.map((x) => x.statement)).size === 1 && new Set(f046.map((x) => x.revision)).size >= 2, revisions: [...new Set(f046.map((x) => x.revision))] },
  { name: "F058/F059 reuse across topic documents is allowed", pass: [f058, f059].every((rows) => new Set(rows.map((x) => x.sourceUri)).size >= 2) }
];

const git = (args) => { try { return execFileSync("git", args, { cwd: repo, encoding: "utf8" }).trim(); } catch { return null; } };
const report = {
  schemaVersion: 1, kind: "knowledge-identity-version-closure-v1", generatedAt: new Date().toISOString(),
  code: { head: git(["rev-parse", "HEAD"]), branch: git(["rev-parse", "--abbrev-ref", "HEAD"]), dirty: Boolean(git(["status", "--porcelain"])) },
  contract: {
    stableId: "canonical assertion identity; same id is not permission to overwrite",
    legalReplacement: "only an explicit supersedesRevision/previousRevision/supersedes equal to the stored revision",
    revisionOnly: "same assertion + same source; evidence may merge",
    generation: "older generation is stale; newer generation with a different assertion requires registry reset",
    nativeId: "same source+nativeId with a different assertion is an identity conflict"
  },
  cases, frozen: { facts: frozenFacts.length, collisionGroups: collisions.length, checks: frozenChecks },
  summary: { cases: cases.length, pass: cases.filter((c) => c.pass).length, frozenPass: frozenChecks.filter((c) => c.pass).length },
  limitations: ["Definition of legal replacement is syntactic (declared predecessor), not semantic.", "A collision is kept for audit; the losing record is not persisted.", "The registry is in-process and does not write back to OpenViking."]
};
report.pass = report.summary.pass === report.summary.cases && report.summary.frozenPass === frozenChecks.length;
fs.writeFileSync(path.join(repo, "docs", "KNOWLEDGE_IDENTITY_VERSION_CLOSURE.json"), JSON.stringify(report, null, 2));
console.log(JSON.stringify({ pass: report.pass, ...report.summary, collisions: collisions.map(([k]) => k) }, null, 2));
if (!report.pass) process.exitCode = 1;