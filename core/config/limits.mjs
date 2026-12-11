import { ConfigError } from "../errors.mjs";

/**
 * §4.4 hard caps. These are ceilings: policy may only narrow within the range.
 * Never redefine these constants elsewhere; CI compares this table with the doc.
 */
export const HARD_LIMITS = Object.freeze({
  maxTokensPerInjection: 600,
  maxTokensPerTurn: 1200,
  sessionRatio: 0.05,
  syncBudgetMs: 800,
  syncBackendCalls: 1,
  taskConcurrencyPerSession: 2,
  taskConcurrencyGlobal: 4,
  httpConcurrency: 2,
  httpCallsPerNeed: 3,
  tier2PerStep: 1,
  tier2PerTurn: 4,
  tier2PerSession: 40,
  tier2TimeoutMs: 1500,
  extractionPerTurn: 3,
  extractionPerTopicPerEpoch: 1,
  extractionTimeoutMs: 4000,
  graphDepth: 2,
  graphNodes: 24,
  graphEdges: 60,
  needOpenCap: 4,
  needThrottlePerTurn: 4,
  counterexampleGroups: 1,
  counterexampleTokens: 200
});

/** Allowed policy ranges (inclusive). Values outside are rejected, not silently clamped. */
export const POLICY_RANGES = Object.freeze({
  maxTokensPerInjection: [400, 600],
  maxTokensPerTurn: [800, 1200],
  sessionRatio: [0.03, 0.05],
  syncBudgetMs: [0, 800],
  syncBackendCalls: [0, 1],
  taskConcurrencyPerSession: [1, 2],
  taskConcurrencyGlobal: [2, 4],
  httpConcurrency: [1, 2],
  httpCallsPerNeed: [2, 3],
  tier2PerStep: [0, 1],
  tier2PerTurn: [0, 4],
  tier2PerSession: [0, 40],
  tier2TimeoutMs: [0, 1500],
  extractionPerTurn: [0, 3],
  extractionPerTopicPerEpoch: [0, 1],
  extractionTimeoutMs: [1500, 4000],
  graphDepth: [0, 2],
  graphNodes: [8, 24],
  graphEdges: [20, 60],
  needOpenCap: [2, 4],
  needThrottlePerTurn: [2, 4],
  counterexampleGroups: [0, 1],
  counterexampleTokens: [0, 200]
});

export function assertWithinPolicy(key, value, rangeOverride = null) {
  const range = rangeOverride ?? POLICY_RANGES[key];
  if (!range) throw new ConfigError(`unknown budget key: ${key}`, { key });
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new ConfigError(`budget ${key} must be a finite number`, { key, value });
  }
  const [min, max] = range;
  if (value < min || value > max) {
    throw new ConfigError(`budget ${key}=${value} outside allowed range [${min}, ${max}]`, { key, value, min, max });
  }
  return value;
}

export function hardLimit(key) {
  if (!(key in HARD_LIMITS)) throw new ConfigError(`unknown hard limit: ${key}`, { key });
  return HARD_LIMITS[key];
}
