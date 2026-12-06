import { normalizeStatement } from "../util/hash.mjs";
import { claimVisibility } from "./semantics.mjs";

/**
 * P4 Knowledge Delta.
 *
 * The delta is computed from what is actually visible in the current request
 * (and the session ledger's rendered text), never from candidate metadata alone.
 * A changed revision, docRevision, fetchedAt or internal score is not a reason
 * to re-inject. Lexical similarity is only a clue: a proposition counts as
 * visible only when its normalized text appears without an external negation,
 * correction or direction mismatch. Complex semantic cases stay as a delta or
 * become potential/unknown rather than being silently marked known.
 */
export function computeKnowledgeDelta({ fact, visibleText = "", known = false, contextState = null, coverage = null, force = false } = {}) {
  const text = String(visibleText ?? "");
  const statement = String(fact?.statement ?? "");
  const statementCheck = statement
    ? claimVisibility({ visibleText: text, claim: statement, similarityThreshold: 0.65 })
    : { visible: false, exact: false, similarity: 0, negated: false, correction: false, direction: null };
  const statementVisible = statementCheck.visible;
  if (force) {
    return { needed: true, fullyKnown: false, increment: 1, reason: "forced", includeStatement: true, conditions: [...(fact?.conditions ?? [])], exceptions: [...(fact?.exceptions ?? [])], includeEvidence: true, includeLifecycle: true, background: false, statementVisible: false };
  }
  // A caller's "known" flag or a session context state is not proof that the
  // proposition is in the visible request. It only suppresses when the visible
  // text actually contains the assertion.
  const contextSaysKnown = known === true || contextState === "fully_known" || coverage?.coverage === "fully_known";
  const conditionsAll = (fact?.conditions ?? []).filter(Boolean);
  const exceptionsAll = (fact?.exceptions ?? []).filter(Boolean);
  const conditionChecks = conditionsAll.map((c) => claimVisibility({ visibleText: text, claim: String(c), similarityThreshold: 0.55 }));
  const exceptionChecks = exceptionsAll.map((e) => claimVisibility({ visibleText: text, claim: String(e), similarityThreshold: 0.55 }));
  const missingConditions = conditionsAll.filter((c, i) => !conditionChecks[i].visible);
  const missingExceptions = exceptionsAll.filter((e, i) => !exceptionChecks[i].visible);
  const includeConditions = missingConditions.length > 0;
  const includeExceptions = missingExceptions.length > 0;

  const LEVEL_WORDS = {
    verified: ["已验证", "verified"], static: ["静态", "static"], config: ["配置", "config"],
    decision: ["决策", "decision"], observation: ["观察", "observation"], conclusion: ["结论", "conclusion"],
    assumption: ["假设", "assumption"], reported: ["用户报告", "reported"], user_reported: ["用户报告", "user_reported"],
    user_decided: ["用户决定", "user_decided"], unverified: ["未验证", "unverified"],
    inference: ["推断", "inference"], unknown: ["未知", "unknown"]
  };
  const levelWords = [
    ...(LEVEL_WORDS[String(fact?.evidenceLevel ?? "")] ?? [String(fact?.evidenceLevel ?? "")]),
    ...(fact?.evidenceStatus ? [String(fact.evidenceStatus), ...(LEVEL_WORDS[String(fact.evidenceStatus)] ?? [])] : [])
  ].filter(Boolean);
  const evidenceVisible = levelWords.some((w) => w && text.includes(w));
  // If the proposition is visible but its evidence label or lifecycle is not,
  // the qualifier is still missing. Re-state the proposition as the anchor for
  // the label instead of injecting a dangling identifier.
  const qualifierMissing = !evidenceVisible || (Boolean(fact?.lifecycleStatus) && !text.includes(String(fact.lifecycleStatus)));
  const includeEvidence = Boolean(fact?.evidenceLevel || fact?.evidenceStatus) && !evidenceVisible;
  const includeLifecycle = Boolean(fact?.lifecycleStatus) && !text.includes(String(fact.lifecycleStatus));

  if (contextSaysKnown && statementVisible && !includeConditions && !includeExceptions && !qualifierMissing) {
    return { needed: false, fullyKnown: true, increment: 0, reason: "fully_known_visible_context", includeStatement: false, conditions: [], exceptions: [], includeEvidence: false, includeLifecycle: false, background: false, statementVisible: true };
  }
  const includeStatement = !statementVisible || qualifierMissing;
  if (!includeStatement && !includeConditions && !includeExceptions && !includeEvidence && !includeLifecycle) {
    return { needed: false, fullyKnown: statementVisible, increment: 0, reason: "no_visible_delta", includeStatement: false, conditions: [], exceptions: [], includeEvidence: false, includeLifecycle: false, background: false, statementVisible };
  }
  // If the proposition is already visible and only conditions remain, keep the
  // statement as a short background anchor for those conditions.
  const background = statementVisible && !qualifierMissing && (includeConditions || includeExceptions);
  const parts = 1 + (includeConditions ? 1 : 0) + (includeExceptions ? 1 : 0) + (includeEvidence ? 0.5 : 0) + (includeLifecycle ? 0.5 : 0);
  const increment = Math.min(1, parts / 3);
  return {
    needed: true,
    fullyKnown: false,
    increment: Number(increment.toFixed(3)),
    reason: contextSaysKnown && !statementVisible
      ? "context_claimed_known_but_not_visible"
      : contextState && contextState !== "fully_known" ? "delta_after_" + contextState : (includeStatement ? "full_fact" : "missing_parts"),
    includeStatement,
    conditions: missingConditions,
    exceptions: missingExceptions,
    includeEvidence,
    includeLifecycle,
    background,
    statementVisible,
    statementExact: statementCheck.exact,
    statementSimilarity: statementCheck.similarity,
    statementNegated: statementCheck.negated,
    statementCorrection: statementCheck.correction,
    statementDirection: statementCheck.direction
  };
}

export function deltaSummary(delta) {
  if (!delta) return null;
  return {
    needed: delta.needed, fullyKnown: delta.fullyKnown, increment: delta.increment,
    reason: delta.reason, statement: delta.includeStatement,
    conditions: delta.conditions?.length ?? 0, exceptions: delta.exceptions?.length ?? 0,
    evidence: delta.includeEvidence, lifecycle: delta.includeLifecycle, background: delta.background,
    statementVisible: delta.statementVisible === true
  };
}
