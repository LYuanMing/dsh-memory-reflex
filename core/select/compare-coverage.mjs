import { select } from "./pipeline.mjs";

const SUPPORTED = ["inferred", "strict", "tier2"];

/**
 * Shadow-only comparative evaluation (m09221). Every mode sees the same needs,
 * the same candidate pool, the same known-context and the same budget; only the
 * coverage rule changes. Nothing here injects, transitions a need or touches the
 * injection ledger: the caller logs the comparison and discards it.
 */
export function compareCoverageModes({ modes, needs, candidatesFor, graph, runtimeFacts, config, logger = null }) {
  const results = [];
  for (const mode of modes) {
    if (!SUPPORTED.includes(mode)) { results.push({ mode, status: "unsupported" }); continue; }
    if (mode === "tier2" && !config.tier2?.enabled) {
      // No model endpoint: report unavailable rather than pretending tier2 ran.
      results.push({ mode, status: "unavailable", reason: "tier2_disabled" });
      continue;
    }
    // tier2 is not a coverageMode; it is annotated coverage on top of inferred
    // rules, so its comparison run uses inferred with the annotations present.
    const selectConfig = {
      ...config,
      select: { ...config.select, coverageMode: mode === "tier2" ? "inferred" : mode }
    };
    const selection = select({ needs, candidatesFor, graph, runtimeFacts, config: selectConfig, logger });
    results.push({
      mode,
      status: "ok",
      decision: selection.decision,
      groups: selection.groups.map((g) => ({
        need: g.need.id,
        facts: g.facts.map((f) => f.id),
        nativeIds: g.facts.map((f) => f.nativeId ?? null),
        tokens: g.score.tokens,
        v: g.score.v
      })),
      tokens: selection.groups.reduce((n, g) => n + g.score.tokens, 0),
      abstained: selection.abstained
    });
  }
  const decisions = new Map(results.filter((r) => r.status === "ok").map((r) => [r.mode, r.decision]));
  const factSets = results.filter((r) => r.status === "ok").map((r) => new Set((r.groups ?? []).flatMap((g) => g.facts)));
  let disagree = false;
  for (let i = 1; i < factSets.length && !disagree; i++) {
    const a = factSets[0];
    const b = factSets[i];
    if (a.size !== b.size) disagree = true;
    else for (const id of a) if (!b.has(id)) { disagree = true; break; }
  }
  return { results, disagree, decisions: Object.fromEntries(decisions) };
}
