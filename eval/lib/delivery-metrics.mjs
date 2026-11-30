export function median(xs) {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
}

export function p95(xs) {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil(s.length * 0.95) - 1)];
}

function bucket() {
  return { admitted: 0, onTime: 0, late: 0, never: 0, injectDecisions: 0, injected: 0 };
}

/**
 * Aggregate runtime delivery episodes.
 *
 * Episode contract (produced by eval/runtime-delivery.mjs):
 * - onTime: a candidate existed at the need's first pre-step decision
 * - late: first candidate appeared at a later step
 * - never: no candidate before the need disappeared
 * - injectDecisionTs: a decision actually selected this need for injection
 * - injectionTs / injectionOnTime: ledger persisted and before the next model call
 */
export function summarizeEpisodes(eps) {
  const admitted = eps.length;
  const onTime = eps.filter((e) => e.onTime).length;
  const late = eps.filter((e) => e.late).length;
  const never = eps.filter((e) => e.never).length;
  const injectionDecisions = eps.filter((e) => e.injectDecisionTs).length;
  const injections = eps.filter((e) => e.injectionTs);
  const injectionOnTime = injections.filter((e) => e.injectionOnTime).length;
  const msToCandidate = eps.filter((e) => e.msToCandidate != null).map((e) => e.msToCandidate);
  const injectionMs = injections.filter((e) => e.injectionMs != null).map((e) => e.injectionMs);
  const byKind = {};
  const byBlocking = { blocking: bucket(), nonBlocking: bucket() };
  for (const e of eps) {
    const k = e.kind ?? "unknown";
    byKind[k] = byKind[k] ?? bucket();
    const b = byBlocking[e.blocking ? "blocking" : "nonBlocking"];
    for (const t of [byKind[k], b]) {
      t.admitted += 1;
      if (e.onTime) t.onTime += 1;
      if (e.late) t.late += 1;
      if (e.never) t.never += 1;
      if (e.injectDecisionTs) t.injectDecisions += 1;
      if (e.injectionTs) t.injected += 1;
    }
  }
  return {
    admitted, onTime, late, never,
    candidateOTR: admitted ? Number((onTime / admitted).toFixed(4)) : null,
    candidateEventuallyOTR: admitted ? Number(((admitted - never) / admitted).toFixed(4)) : null,
    injectionDecisions, injections: injections.length,
    missingInjections: injectionDecisions - injections.length,
    injectionOnTime, injectionOTR: injectionDecisions ? Number((injectionOnTime / injectionDecisions).toFixed(4)) : null,
    candidateLatencyMs: { p50: median(msToCandidate), p95: p95(msToCandidate), samples: msToCandidate.length },
    injectionLatencyMs: { p50: median(injectionMs), p95: p95(injectionMs), samples: injectionMs.length },
    byKind, byBlocking
  };
}
