export function rate(rows, key) {
  if (!rows.length) return null;
  return rows.filter((row) => row[key]).length / rows.length;
}

export function mean(values) {
  const nums = values.filter((v) => Number.isFinite(v));
  if (!nums.length) return null;
  return nums.reduce((a, b) => a + b, 0) / nums.length;
}

export function percentile(values, p) {
  const nums = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (!nums.length) return null;
  const idx = Math.min(nums.length - 1, Math.max(0, Math.ceil((p / 100) * nums.length) - 1));
  return nums[idx];
}

/** Summarize set-level sufficiency rows: one row per case and retrieval mode. */
export function summarizeSufficiency(rows) {
  const modes = [...new Set(rows.map((r) => r.mode))].sort();
  const byMode = {};
  for (const mode of modes) {
    const subset = rows.filter((r) => r.mode === mode);
    byMode[mode] = {
      cases: subset.length,
      seedRecall: rate(subset, "seedHit"),
      evidenceRecall: rate(subset, "evidenceHit"),
      setRecall: rate(subset, "setHit"),
      seedOnly: rate(subset, "seedOnly"),
      evidenceOnly: rate(subset, "evidenceOnly"),
      mrr: mean(subset.map((r) => r.evidenceRank ? 1 / r.evidenceRank : 0)),
      latencyP50: percentile(subset.map((r) => r.latencyMs), 50),
      latencyP95: percentile(subset.map((r) => r.latencyMs), 95)
    };
  }
  return { modes: byMode };
}

export function summarizeByQuery(rows) {
  const out = {};
  for (const queryKind of [...new Set(rows.map((r) => r.queryKind))].sort()) {
    out[queryKind] = summarizeSufficiency(rows.filter((r) => r.queryKind === queryKind));
  }
  return out;
}
