const STALE = new Set(["superseded", "outdated", "retired", "historical", "expired", "invalid", "revoked"]);

export function staleLifecycle(fact) {
  const lifecycle = String(fact?.lifecycleStatus ?? "").toLowerCase();
  const eligibility = String(fact?.eligibilityStatus ?? "").toLowerCase();
  return STALE.has(lifecycle) || eligibility === "ineligible"
    || (fact?.ksc?.supersession?.supersededBy?.length ?? 0) > 0;
}

/**
 * Resolve KSC lifecycle for facts that are about to be injected but did not
 * come from Fact API. Topic and FactIndex rows predate KSC, so the selector
 * can only see their text. This is a pre-injection check, not a retriever:
 * it never adds a replacement fact and never bypasses scope.
 *
 * - stale/ineligible -> drop the whole group (facts are atomic)
 * - current -> attach the resolved lifecycle/eligibility/risk for revalidation
 * - unresolved/error -> keep the fact; downstream validity still decides
 */
export async function qualifySelectedFacts({ groups = [], resolve, scopeUri = null, timeoutMs = null } = {}) {
  const out = [];
  const dropped = [];
  let annotated = 0;
  for (const group of groups) {
    const needId = group.need?.id ?? group.needId ?? null;
    let ok = true;
    const facts = [];
    for (const fact of group.facts ?? []) {
      if (!resolve || !fact?.sourceUri || !fact?.nativeId || fact?.ksc || fact?.origin === "fact-api") {
        facts.push(fact);
        continue;
      }
      try {
        const resolved = await resolve(fact, { scopeUri: fact.scopeUri ?? scopeUri, timeoutMs });
        const old = resolved?.facts?.[0] ?? null;
        if (!old) { facts.push(fact); continue; }
        if (staleLifecycle(old)) {
          dropped.push({ needId, factId: fact.id, nativeId: fact.nativeId, sourceUri: fact.sourceUri, lifecycleStatus: old.lifecycleStatus ?? null, eligibilityStatus: old.eligibilityStatus ?? null });
          ok = false;
          break;
        }
        fact.ksc = old.ksc ?? null;
        fact.lifecycleStatus = old.lifecycleStatus ?? fact.lifecycleStatus ?? null;
        fact.lifecycleBasis = old.lifecycleBasis ?? fact.lifecycleBasis ?? null;
        fact.eligibilityStatus = old.eligibilityStatus ?? fact.eligibilityStatus ?? null;
        fact.riskOverlay = old.riskOverlay ?? fact.riskOverlay ?? null;
        fact.factUid = old.factUid ?? fact.factUid ?? null;
        annotated += 1;
        facts.push(fact);
      } catch {
        facts.push(fact);
      }
    }
    if (ok) out.push({ ...group, facts });
  }
  return { groups: out, dropped, annotated, changed: dropped.length > 0 || annotated > 0 };
}
