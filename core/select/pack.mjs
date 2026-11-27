import { scoreGroup } from "./value.mjs";

/**
 * Group-level knapsack: groups are atomic, omitted when they do not fit. No fact
 * truncation, no "best single fact" fallback.
 */
export function packGroups({ groups, config }) {
  const sorted = [...groups].sort((a, b) => (b.score.v / Math.max(1, b.score.tokens)) - (a.score.v / Math.max(1, a.score.tokens)));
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
