import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { applyPolicy, loadPolicy, validatePolicy } from "../../core/policy/policy.mjs";
import { normalizeConfig } from "../../core/config/schema.mjs";

test("policy normalizes weights and narrows budgets within caps", () => {
  const cfg = normalizeConfig({ mode: "shadow", scope: { project: "p" } });
  const p = { schemaVersion: 1, id: "p1", select: { blockingWeight: 0.3, evidenceWeight: 0.3 }, budgets: { maxTokensPerInjection: 500, syncBudgetMs: 600 } };
  const out = applyPolicy(cfg, p);
  assert.equal(out.select.blockingWeight, 0.5);
  assert.equal(out.select.evidenceWeight, 0.5);
  assert.equal(out.budgets.maxTokensPerInjection, 500);
  assert.equal(out.policyApplied.id, "p1");
});

test("policy rejects weights outside bounds and budgets above hard caps", () => {
  assert.throws(() => validatePolicy({ schemaVersion: 1, id: "x", select: { blockingWeight: 0.9 } }), /outside/);
  assert.throws(() => validatePolicy({ schemaVersion: 1, id: "x", budgets: { maxTokensPerInjection: 900 } }), /outside/);
  assert.throws(() => validatePolicy({ schemaVersion: 2, id: "x" }), /schemaVersion/);
});

test("checked-in offline policy is valid and applicable", () => {
  const path = fileURLToPath(new URL("../../eval/policy-v1.json", import.meta.url));
  const policy = loadPolicy(path);
  assert.equal(policy.id, "policy-v1-real-snapshot");
  const out = applyPolicy(normalizeConfig({ mode: "shadow", scope: { project: "p" } }), policy);
  assert.equal(out.budgets.maxTokensPerInjection, policy.budgets.maxTokensPerInjection);
  const sum = out.select.blockingWeight + out.select.evidenceWeight + out.select.uniquenessWeight + out.select.gapWeight;
  assert.ok(Math.abs(sum - 1) < 1e-9);
});

test("loadPolicy reads JSON from disk", () => {
  const dir = mkdtempSync("D:/OpenVikingData/_work/test-policy-");
  const path = join(dir, "policy.json");
  writeFileSync(path, JSON.stringify({ schemaVersion: 1, id: "disk", budgets: { needOpenCap: 3 } }));
  assert.equal(loadPolicy(path).id, "disk");
});
