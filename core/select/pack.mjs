import { scoreGroup } from "./value.mjs";

/**
 * Group-level knapsack: groups are atomic, omitted when they do not fit. No fact
 * truncation, no "best single fact" fallback.
 */
export function packGroups({ groups, config }) {
  // rank is the value used to choose among feasible groups (it may include
  // marginal knowledge gain). Packing must use the same ranking, otherwise a
  // low-V/high-gain group can be dropped for a high-V/low-gain one.
  const sorted = [...groups].sort((a, b) => {
    const ra = a.score.rank ?? a.score.v, rb = b.score.rank ?? b.score.v;
    return (rb / Math.max(1, b.score.tokens)) - (ra / Math.max(1, a.score.tokens));
  });
  const chosen = [];
  let used = 0;
  const rejected = [];
  for (const g of sorted) {
    if (g.score.v <= config.select.valueEpsilon) { rejected.push({ id: g.need.id, reason: "non_positive_value" }); continue; }
    if (g.score.tokens > config.budgets.maxTokensPerInjection) { rejected.push({ id: g.need.id, reason: "over_group_budget" }); continue; }
    if (used + g.score.tokens > config.budgets.maxTokensPerInjection) { rejected.push({ id: g.need.id, reason: "over_injection_budget" }); continue; }
    chosen.push(g);
    used += g.score.tokens;
  }
  return { chosen, rejected, used };
}
