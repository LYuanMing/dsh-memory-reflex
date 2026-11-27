import { readFileSync } from "node:fs";
import { ConfigError } from "../errors.mjs";
import { assertWithinPolicy, HARD_LIMITS } from "../config/limits.mjs";

export const POLICY_SCHEMA_VERSION = 1;
export const POLICY_BOUNDS = Object.freeze({
  blockingWeight: [0.2, 0.5],
  evidenceWeight: [0.1, 0.4],
  uniquenessWeight: [0.05, 0.35],
  gapWeight: [0.05, 0.35]
});

export function validatePolicy(policy) {
  if (!policy || typeof policy !== "object") throw new ConfigError("policy must be an object", {});
  if (policy.schemaVersion !== POLICY_SCHEMA_VERSION) throw new ConfigError("policy.schemaVersion must be 1", { value: policy.schemaVersion });
  if (!policy.id || typeof policy.id !== "string") throw new ConfigError("policy.id is required", {});
  const select = policy.select ?? {};
  for (const [key, [min, max]] of Object.entries(POLICY_BOUNDS)) {
    if (select[key] === undefined) continue;
    const v = select[key];
    if (typeof v !== "number" || !Number.isFinite(v) || v < min || v > max) {
      throw new ConfigError("policy.select." + key + " outside [" + min + ", " + max + "]", { key, value: v });
    }
  }
  const budgets = policy.budgets ?? {};
  for (const [key, value] of Object.entries(budgets)) {
    assertWithinPolicy(key, value);
    if (value > HARD_LIMITS[key]) throw new ConfigError("policy budget exceeds hard cap", { key, value });
  }
  return policy;
}

export function loadPolicy(path) {
  let parsed;
  try { parsed = JSON.parse(readFileSync(path, "utf8")); }
  catch (error) { throw new ConfigError("cannot read policy " + path + ": " + String(error?.message ?? error), { path }); }
  return validatePolicy(parsed);
}

export function applyPolicy(config, policy) {
  validatePolicy(policy);
  const cfg = structuredClone(config);
  const select = policy.select ?? {};
  const keys = Object.keys(POLICY_BOUNDS).filter((k) => select[k] !== undefined);
  if (keys.length) {
    for (const k of keys) cfg.select[k] = select[k];
    const total = keys.reduce((n, k) => n + cfg.select[k], 0);
    if (total > 0) for (const k of keys) cfg.select[k] = cfg.select[k] / total;
  }
  for (const [k, v] of Object.entries(policy.budgets ?? {})) {
    if (k in cfg.budgets) cfg.budgets[k] = v;
  }
  cfg.policyApplied = { id: policy.id, schemaVersion: policy.schemaVersion, at: new Date().toISOString() };
  return cfg;
}
