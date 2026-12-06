import { normalizeStatement } from "../util/hash.mjs";
import { bigramContainment } from "../util/text.mjs";

/**
 * P3 Knowledge Delta.
 *
 * The delta is computed from what is actually visible in the current request
 * (and the session ledger's rendered text), never from candidate metadata alone.
 * A changed revision, docRevision, fetchedAt or internal score is not a reason
 * to re-inject. When only a condition or evidence state is missing, the delta
 * keeps the proposition as minimal background and emits only the missing part.
 */
export function computeKnowledgeDelta({ fact, visibleText = "", known = false, contextState = null, coverage = null, force = false } = {}) {
  const text = String(visibleText ?? "");
  const statement = String(fact?.statement ?? "");
  const normalizedText = normalizeStatement(text);
  const statementVisible = Boolean(statement) && (
    normalizedText.includes(normalizeStatement(statement))
    || bigramContainment(text, statement) >= 0.92
  );
  if (force) {
    return { needed: true, fullyKnown: false, increment: 1, reason: "forced", includeStatement: true, conditions: [...(fact?.conditions ?? [])], exceptions: [...(fact?.exceptions ?? [])], includeEvidence: true, includeLifecycle: true, background: false };
  }
  if (known && !contextState && !coverage) {
    return { needed: false, fullyKnown: true, increment: 0, reason: "known", includeStatement: false, conditions: [], exceptions: [], includeEvidence: false, includeLifecycle: false, background: false };
  }
  if (contextState === "fully_known" || (coverage && coverage.coverage === "fully_known")) {
    return { needed: false, fullyKnown: true, increment: 0, reason: "fully_known_context", includeStatement: false, conditions: [], exceptions: [], includeEvidence: false, includeLifecycle: false, background: false };
  }
  const conditionsAll = (fact?.conditions ?? []).filter(Boolean);
  const exceptionsAll = (fact?.exceptions ?? []).filter(Boolean);
  const missingConditions = conditionsAll.filter((c) => {
    const s = String(c);
    if (!s) return false;
    return !(normalizedText.includes(normalizeStatement(s)) || bigramContainment(text, s) >= 0.65);
  });
  const missingExceptions = exceptionsAll.filter((e) => {
    const s = String(e);
    return !(normalizedText.includes(normalizeStatement(s)) || bigramContainment(text, s) >= 0.65);
  });
  const includeConditions = missingConditions.length > 0;
  const includeExceptions = missingExceptions.length > 0;
  // Evidence/lifecycle are part of the meaning of an assertion, but only when
  // the current visible text does not already carry an equivalent label.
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
  // If the proposition is already visible but its evidence label is not, the
  // qualifier is still missing. Re-state the proposition as the anchor for the
  // label instead of injecting a dangling identifier.
  const qualifierMissing = !evidenceVisible || (Boolean(fact?.lifecycleStatus) && !text.includes(String(fact.lifecycleStatus)));
  const includeEvidence = Boolean(fact?.evidenceLevel || fact?.evidenceStatus) && !evidenceVisible;
  const includeLifecycle = Boolean(fact?.lifecycleStatus) && !text.includes(String(fact.lifecycleStatus));
  const includeStatement = !statementVisible || qualifierMissing;
  // Revision-only changes and metadata-only differences produce no delta.
  if (!includeStatement && !includeConditions && !includeExceptions && !includeEvidence && !includeLifecycle) {
    return { needed: false, fullyKnown: statementVisible, increment: 0, reason: "no_visible_delta", includeStatement: false, conditions: [], exceptions: [], includeEvidence: false, includeLifecycle: false, background: false };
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
    reason: contextState && contextState !== "fully_known" ? "delta_after_" + contextState : (includeStatement ? "full_fact" : "missing_parts"),
    includeStatement,
    conditions: missingConditions,
    exceptions: missingExceptions,
    includeEvidence,
    includeLifecycle,
    background,
    statementVisible
  };
}

export function deltaSummary(delta) {
  if (!delta) return null;
  return {
    needed: delta.needed, fullyKnown: delta.fullyKnown, increment: delta.increment,
    reason: delta.reason, statement: delta.includeStatement,
    conditions: delta.conditions?.length ?? 0, exceptions: delta.exceptions?.length ?? 0,
    evidence: delta.includeEvidence, lifecycle: delta.includeLifecycle, background: delta.background
  };
}
