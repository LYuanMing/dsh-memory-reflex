const STIMULI = ["user-message", "tool-result", "tool-start", "unknown"];

function pct(part, total) {
  return total ? +(part / total).toFixed(4) : null;
}

function quantile(sorted, q) {
  if (!sorted.length) return null;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return sorted[lo];
  return +(sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo)).toFixed(1);
}

function groupInjectionSteps(preSteps) {
  const first = new Map();
  const all = new Map();
  for (const d of preSteps) {
    for (const g of d.groups ?? []) {
      const need = g.need;
      if (!need) continue;
      const step = Number(d.step ?? 0);
      if (!all.has(need)) all.set(need, []);
      all.get(need).push(step);
      if (!first.has(need) || step < first.get(need)) first.set(need, step);
    }
  }
  return { first, all };
}

/**
 * Shadow observation metrics (§12.4 / m09221). Pure: takes already-parsed
 * decisions and ledger rows plus the parsed window, returns aggregates.
 * Nothing here is a quality verdict; it only characterises what shadow did.
 */
export function computeShadowMetrics({
  decisions = [],
  ledger = [],
  onTimeSteps = 2,
  lambdaToken = 0.0002,
  horizonRequests = 10
} = {}) {
  const preSteps = decisions.filter((d) => d.kind === "pre_step_decision");
  const admissions = decisions.filter((d) => d.kind === "need_admitted");
  const recalls = decisions.filter((d) => d.kind === "recall_result" || d.kind === "recall_ready" || d.kind === "async_recall_result");
  const { first } = groupInjectionSteps(preSteps);

  const byStimulus = Object.fromEntries(STIMULI.map((s) => [s, { admitted: 0, injected: 0, onTime: 0 }]));
  const needsByKind = {};
  const needsByGap = {};
  for (const a of admissions) {
    const stimulus = STIMULI.includes(a.stimulus) ? a.stimulus : "unknown";
    const bucket = byStimulus[stimulus];
    bucket.admitted++;
    needsByKind[a.needKind ?? "unknown"] = (needsByKind[a.needKind ?? "unknown"] ?? 0) + 1;
    needsByGap[a.gap ?? "unknown"] = (needsByGap[a.gap ?? "unknown"] ?? 0) + 1;
    const at = first.get(a.id);
    if (at !== undefined) {
      bucket.injected++;
      const delta = at - Number(a.step ?? 0);
      if (delta >= 0 && delta <= onTimeSteps) bucket.onTime++;
    }
  }

  // A need counts as "never available" when no later pre-step decision ever saw
  // a candidate for it. Step counters lag the async callback, so candidate
  // availability at a decision is the honest signal, not ready-step arithmetic.
  const availableAt = new Map();
  for (const d of preSteps) {
    for (const c of d.candidates ?? []) {
      if (!c.need || !(c.candidateIds ?? []).length) continue;
      const step = Number(d.step ?? 0);
      if (!availableAt.has(c.need) || step < availableAt.get(c.need)) availableAt.set(c.need, step);
    }
  }
  // Older audits predate candidate logging; without a candidates field the
  // availability numbers would read as "never available" when they are simply
  // unobserved. Report them as unknown instead of a false zero.
  const candidateInstrumented = preSteps.some((d) => Array.isArray(d.candidates));
  let lateReady = 0;
  for (const a of admissions) {
    const at = availableAt.get(a.id);
    if (at === undefined || at <= Number(a.step ?? 0)) lateReady++;
  }
  if (!candidateInstrumented) lateReady = null;

  const abstained = preSteps.flatMap((d) => d.abstained ?? []);
  const abstainReasons = {};
  for (const a of abstained) abstainReasons[a.reason ?? "unknown"] = (abstainReasons[a.reason ?? "unknown"] ?? 0) + 1;

  const latencies = recalls.map((r) => Number(r.durationMs)).filter((n) => Number.isFinite(n) && n >= 0).sort((a, b) => a - b);
  const syncLatencies = recalls.filter((r) => r.sync === true).map((r) => Number(r.durationMs)).filter(Number.isFinite).sort((a, b) => a - b);
  const asyncLatencies = recalls.filter((r) => r.sync !== true).map((r) => Number(r.durationMs)).filter(Number.isFinite).sort((a, b) => a - b);

  const committed = ledger.filter((r) => r.kind === "injection_committed");
  let committedTokens = 0;
  const facts = new Set();
  for (const r of committed) {
    committedTokens += Number(r.tokens ?? 0);
    for (const f of r.facts ?? []) if (f?.id) facts.add(f.id);
  }

  const phases = {};
  for (const d of preSteps) {
    const phase = Number(d.turn ?? 0) <= 1 ? "first_turn" : "later_turn";
    phases[phase] ??= { decisions: 0, injected: 0, tokens: 0 };
    phases[phase].decisions++;
    phases[phase].tokens += (d.groups ?? []).reduce((n, g) => n + Number(g.tokens ?? 0), 0);
    if ((d.groups ?? []).length) phases[phase].injected++;
  }

  const sessions = new Set(decisions.map((d) => d.sessionId).filter(Boolean));
  const stamps = decisions.map((d) => d.ts).filter(Boolean).sort();
  const firstAt = stamps[0] ?? null;
  const lastAt = stamps[stamps.length - 1] ?? null;
  const days = firstAt && lastAt ? +((Date.parse(lastAt) - Date.parse(firstAt)) / 86400000).toFixed(2) : 0;

  // A need can be "answered" without an injection when the gate proves the gap is
  // not covered; that is a correct abstention, not a missed recall.
  const answeredNeeds = new Set();
  for (const d of preSteps) {
    for (const g of d.groups ?? []) if (g.need) answeredNeeds.add(g.need);
    for (const a of d.abstained ?? []) {
      if (a.need && a.reason && a.reason !== "no_candidates") answeredNeeds.add(a.need);
    }
  }

  const userAdmissions = admissions.filter((a) => a.stimulus === "user-message");
  const longMessageAdmissions = userAdmissions.filter((a) => a.longMessage === true).length;
  const questionChars = userAdmissions.map((a) => Number(a.questionChars)).filter((n) => Number.isFinite(n)).sort((a, b) => a - b);
  const toolAdmitted = byStimulus["tool-result"].admitted + byStimulus["tool-start"].admitted;
  const toolInjected = byStimulus["tool-result"].injected + byStimulus["tool-start"].injected;

  return {
    schemaVersion: 1,
    window: { firstAt, lastAt, days, decisions: preSteps.length, sessions: sessions.size },
    needs: {
      admitted: admissions.length,
      byStimulus,
      byKind: needsByKind,
      byGap: needsByGap,
      toolTriggered: { admitted: toolAdmitted, injected: toolInjected, recallRate: pct(toolInjected, toolAdmitted), neverAvailable: candidateInstrumented ? admissions.filter((a) => ["tool-result", "tool-start"].includes(a.stimulus) && availableAt.get(a.id) === undefined).length : null },
      longMessage: {
        admitted: longMessageAdmissions,
        userMessages: userAdmissions.length,
        share: pct(longMessageAdmissions, userAdmissions.length),
        questionChars: { p50: quantile(questionChars, 0.5), p95: quantile(questionChars, 0.95), n: questionChars.length }
      }
    },
    decisions: {
      preSteps: preSteps.length,
      injected: preSteps.filter((d) => (d.groups ?? []).length > 0).length,
      abstained: preSteps.filter((d) => (d.groups ?? []).length === 0).length,
      abstainReasons
    },
    onTime: {
      // Denominator is every admitted need, not only the injected ones: a need
      // that never reaches the next decision is an on-time recall failure.
      windowSteps: onTimeSteps,
      admitted: admissions.length,
      injected: admissions.filter((a) => first.has(a.id)).length,
      // Injection OTR above is confounded by the K=0 gate: a need whose facts
      // arrived on time but did not cover the gap is a correct abstention, not a
      // late recall. Candidate OTR measures the recall layer on its own.
      candidateAvailable: candidateInstrumented
        ? admissions.filter((a) => {
          const at = availableAt.get(a.id);
          return at !== undefined && at - Number(a.step ?? 0) <= onTimeSteps;
        }).length
        : null,
      candidateRate: candidateInstrumented
        ? pct(admissions.filter((a) => {
          const at = availableAt.get(a.id);
          return at !== undefined && at - Number(a.step ?? 0) <= onTimeSteps;
        }).length, admissions.length)
        : null,
      neverAvailable: lateReady,
      rate: pct(admissions.filter((a) => {
        const at = first.get(a.id);
        return at !== undefined && at - Number(a.step ?? 0) <= onTimeSteps;
      }).length, admissions.length),
      answered: admissions.filter((a) => answeredNeeds.has(a.id)).length,
      answeredRate: pct(admissions.filter((a) => answeredNeeds.has(a.id)).length, admissions.length),
      byStimulus: Object.fromEntries(Object.entries(byStimulus).map(([k, v]) => [k, { rate: pct(v.onTime, v.injected), injected: v.injected }]))
    },
    latency: {
      samples: latencies.length,
      p50: quantile(latencies, 0.5),
      p95: quantile(latencies, 0.95),
      max: latencies.length ? latencies[latencies.length - 1] : null,
      sync: { samples: syncLatencies.length, p50: quantile(syncLatencies, 0.5), p95: quantile(syncLatencies, 0.95) },
      async: { samples: asyncLatencies.length, p50: quantile(asyncLatencies, 0.5), p95: quantile(asyncLatencies, 0.95) }
    },
    rent: {
      committedInjections: committed.length,
      committedTokens,
      uniqueFacts: facts.size,
      lambdaToken,
      horizonRequests,
      estimatedRentUnits: +(committedTokens * lambdaToken * horizonRequests).toFixed(4),
      note: "estimate only: tokens x lambda x remaining requests; not a measured task cost"
    },
    phases
  };
}

export function renderShadowMetricsMarkdown(m, { generatedAt = null } = {}) {
  const rows = Object.entries(m.needs.byStimulus).map(([k, v]) =>
    "| " + k + " | " + v.admitted + " | " + v.injected + " | " + (m.onTime.byStimulus[k]?.rate ?? "n/a") + " |");
  return [
    "# Shadow metrics",
    "",
    "- generatedAt: " + (generatedAt ?? "n/a"),
    "- window: " + m.window.days + " days, " + m.window.decisions + " decisions, " + m.window.sessions + " session(s)",
    "- first/last: " + m.window.firstAt + " / " + m.window.lastAt,
    "",
    "| stimulus | needs admitted | needs injected | on-time rate |",
    "|---|---|---|---|",
    ...rows,
    "",
    "- tool-triggered recall rate: " + (m.needs.toolTriggered.recallRate ?? "n/a") + " (" + m.needs.toolTriggered.injected + "/" + m.needs.toolTriggered.admitted + "), never-available " + (m.needs.toolTriggered.neverAvailable ?? "unknown"),
    "- long user messages (>800 chars) among admissions: " + (m.needs.longMessage?.admitted ?? "n/a") + "/" + (m.needs.longMessage?.userMessages ?? "n/a") + " (share " + (m.needs.longMessage?.share ?? "n/a") + "; question chars p50/p95 " + (m.needs.longMessage?.questionChars?.p50 ?? "n/a") + "/" + (m.needs.longMessage?.questionChars?.p95 ?? "n/a") + ")",
    "- OTR (window " + m.onTime.windowSteps + " steps): " + (m.onTime.rate ?? "n/a") + " (injected " + m.onTime.injected + " of " + m.onTime.admitted + " admitted; never-available " + (m.onTime.neverAvailable ?? "unknown") + ")",
    "- candidate OTR (recall layer only): " + (m.onTime.candidateRate ?? "n/a") + (m.onTime.candidateAvailable === null ? " (candidates were not logged in this window)" : " (" + m.onTime.candidateAvailable + " of " + m.onTime.admitted + " admitted saw candidates within the window)"),
    "- answered by a decision (inject or coverage-backed abstain): " + (m.onTime.answeredRate ?? "n/a") + " (" + m.onTime.answered + "/" + m.onTime.admitted + ")",
    "- latency p50/p95: " + (m.latency.p50 ?? "n/a") + " / " + (m.latency.p95 ?? "n/a") + " ms over " + m.latency.samples + " recalls",
    "- committed: " + m.rent.committedInjections + " injections, " + m.rent.committedTokens + " tokens, rent estimate " + m.rent.estimatedRentUnits,
    "- abstain reasons: " + JSON.stringify(m.decisions.abstainReasons),
    ""
  ].join("\n");
}
