import { readFileSync } from "node:fs";

export function parseJsonl(path) {
  const out = [];
  for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
    if (!line.trim()) continue;
    try { out.push(JSON.parse(line)); } catch { /* ignore malformed line */ }
  }
  return out;
}

export function computeMetrics({ decisions = [], ledger = [], feedback = [], onTimeSteps = 2 } = {}) {
  const admissions = decisions.filter((d) => d.kind === "need_admitted");
  const preSteps = decisions.filter((d) => d.kind === "pre_step_decision");
  const injections = [];
  for (const d of preSteps) for (const g of d.groups ?? []) injections.push({ need: g.need, step: d.step, turn: d.turn, facts: g.facts ?? [], tokens: g.tokens ?? 0 });
  const firstInjection = new Map();
  for (const inj of injections) if (!firstInjection.has(inj.need)) firstInjection.set(inj.need, inj.step);
  let onTime = 0;
  for (const a of admissions) {
    const at = firstInjection.get(a.id);
    if (at !== undefined && at - Number(a.step ?? 0) <= onTimeSteps) onTime++;
  }
  const uniqueFacts = new Set();
  let committedTokens = 0;
  for (const r of ledger.filter((x) => x.kind === "injection_committed")) {
    committedTokens += Number(r.tokens ?? 0);
    for (const f of r.facts ?? []) if (f?.id) uniqueFacts.add(f.id);
  }
  const signals = {};
  let positive = 0;
  for (const f of feedback.filter((x) => x.kind === "feedback")) {
    signals[f.signal] = (signals[f.signal] ?? 0) + 1;
    if (Number(f.weight ?? 0) > 0) positive++;
  }
  const abstains = preSteps.filter((d) => d.decision === "abstain");
  return {
    schemaVersion: 1,
    needsAdmitted: admissions.length,
    needsByKind: admissions.reduce((m, a) => { m[a.needKind] = (m[a.needKind] ?? 0) + 1; return m; }, {}),
    preSteps: preSteps.length,
    injectionDecisions: injections.length,
    abstainDecisions: abstains.length,
    abstainRate: preSteps.length ? +(abstains.length / preSteps.length).toFixed(4) : 0,
    onTimeRecallRate: admissions.length ? +(onTime / admissions.length).toFixed(4) : null,
    onTimeWindowSteps: onTimeSteps,
    committedInjections: ledger.filter((x) => x.kind === "injection_committed").length,
    committedTokens,
    uniqueFacts: uniqueFacts.size,
    feedbackSignals: signals,
    feedbackPositive: positive,
    feedbackPositiveRate: Object.values(signals).reduce((a, b) => a + b, 0) ? +(positive / Object.values(signals).reduce((a, b) => a + b, 0)).toFixed(4) : null,
    suspectedUnused: feedback.filter((x) => x.kind === "feedback" && x.suspectedUnused).length
  };
}

export function renderMetricsMarkdown(m) {
  return [
    "# Memory Reflex Metrics",
    "",
    "| 指标 | 值 |",
    "|---|---|",
    "| needs admitted | " + m.needsAdmitted + " |",
    "| injection decisions | " + m.injectionDecisions + " |",
    "| abstain rate | " + m.abstainRate + " |",
    "| on-time recall rate (window " + m.onTimeWindowSteps + " steps) | " + (m.onTimeRecallRate ?? "n/a") + " |",
    "| committed injections / tokens | " + m.committedInjections + " / " + m.committedTokens + " |",
    "| unique facts | " + m.uniqueFacts + " |",
    "| feedback positive rate | " + (m.feedbackPositiveRate ?? "n/a") + " |",
    "| suspected unused | " + m.suspectedUnused + " |",
    ""
  ].join("\n");
}
