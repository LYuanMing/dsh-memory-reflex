import { normalizeStatement } from "../util/hash.mjs";
import { normalizeSpace } from "../util/text.mjs";

/**
 * Knowledge Validity Gate needs to tell four very different backend signals
 * apart. A Reflex that treats every evolution marker as "the old fact is dead"
 * discards knowledge that is still true, and a Reflex that ignores committed
 * replacements injects values that the project already corrected.
 *
 *   knowledge_invalidation    the value was replaced and the replacement is
 *                             authoritative and in scope -> old is unusable now
 *   expression_consolidation  the same knowledge restated/merged (REFINE,
 *                             DUPLICATE, equivalent value) -> old is still true
 *   evidence_upgrade          same value, stronger evidence -> old is still true
 *   unresolved_conflict       a CONTRADICT proposal exists but no committed
 *                             relation confirms it -> both stay usable, marked
 *   pending_evolution         a SUPERSEDE/REFINE proposal exists that Memory Ops
 *                             has not committed -> old stays usable, marked
 *   successor_unresolved      an authoritative replacement is known but the
 *                             replacement assertion cannot be fetched now
 */
export const EVOLUTION_KINDS = Object.freeze([
  "none",
  "knowledge_invalidation",
  "expression_consolidation",
  "evidence_upgrade",
  "unresolved_conflict",
  "pending_evolution",
  "successor_unresolved"
]);

// Only a lifecycle derived from a committed relation or an explicit edit is
// authoritative. "confirmed_not_committed", "derived_supported",
// "unknown_not_recorded" and similar proposals do not kill a fact on their own.
const AUTHORITATIVE_BASES = new Set([
  "explicit_authoritative",
  "relation_inferred",
  "authoritative_transaction",
  "isolated_authoritative_transaction",
  "isolated_eval"
]);
const OLD_LIFECYCLES = new Set(["superseded", "retired", "outdated"]);
const EVIDENCE_RANK = { unknown: 0, inference: 1, assumption: 1, unverified: 2, reported: 3, observation: 3, user_reported: 3, user_decided: 4, conclusion: 4, decision: 5, config: 5, static: 6, verified: 7 };

function basisOf(ksc) {
  return String(ksc?.lifecycle?.basis ?? "").toLowerCase();
}

function evidenceRank(fact) {
  const level = String(fact?.evidenceLevel ?? fact?.ksc?.evidenceLevel ?? "").toLowerCase();
  return EVIDENCE_RANK[level] ?? 0;
}

function numbersOf(text) {
  return (String(text ?? "").match(/-?\d+(?:\.\d+)?/g) ?? []).map((n) => String(Number(n)));
}

/**
 * Two assertions carry the same knowledge when the normalized statement is
 * equal, or when both name the same attribute and the same value set. This is a
 * conservative equivalence: different wording with different numbers is never
 * merged, so a real correction is not mistaken for a restatement.
 */
export function sameKnowledge(left, right) {
  if (!left || !right) return false;
  const a = normalizeStatement(left);
  const b = normalizeStatement(right);
  if (!a || !b) return false;
  if (a === b) return true;
  const an = numbersOf(left);
  const bn = numbersOf(right);
  if (!an.length || !bn.length) return false;
  if (an.join(",") !== bn.join(",")) return false;
  const share = (x, y) => x && y && (x.includes(y) || y.includes(x));
  const la = String(left);
  const lb = String(right);
  const owners = ["openviking", "dsharness", "ollama", "vllm", "embedding", "max_concurrent", "timeout", "max_tokens"];
  return share(la.toLowerCase(), lb.toLowerCase()) && owners.some((o) => la.toLowerCase().includes(o) && lb.toLowerCase().includes(o));
}

/**
 * @param {object} input
 * @param {object} input.fact           the candidate fact
 * @param {object|null} input.successor resolved replacement for the same
 *                                      knowledge key, when the caller could fetch it
 * @param {boolean} input.historical    whether the question asks about the past
 */
export function classifyEvolution({ fact, successor = null, historical = false } = {}) {
  const ksc = fact?.ksc ?? null;
  const status = String(ksc?.lifecycle?.status ?? fact?.lifecycleStatus ?? "unknown").toLowerCase();
  const basis = basisOf(ksc);
  const supersededBy = (ksc?.supersession?.supersededBy ?? fact?.supersededBy ?? []).filter(Boolean);
  const conflictStatus = String(ksc?.conflictStatus ?? fact?.conflictStatus ?? "").toLowerCase();
  const replaced = supersededBy.length > 0 || OLD_LIFECYCLES.has(status);
  const markedConflict = conflictStatus === "suspected" || conflictStatus === "unresolved" || conflictStatus === "proposed";

  const out = (kind, reason, extra = {}) => ({
    kind,
    reason,
    authoritativeBasis: AUTHORITATIVE_BASES.has(basis),
    basis: basis || null,
    lifecycleStatus: status,
    supersededBy,
    ...extra
  });

  if (!replaced && !markedConflict) return out("none", "no_evolution_signal");

  // A conflict proposal that no committed relation confirms must not delete
  // either side. Both remain usable, and the injection block tells the agent to
  // verify. This is the "unresolved conflict" branch, not an invalidation.
  if (!replaced && markedConflict) {
    return out("unresolved_conflict", "unresolved_conflict_proposal");
  }

  // A fact whose own lifecycle says superseded/retired — with no relation that
  // named a successor — is declared non-current by the record itself. We do not
  // present it as a conditional current value; the old value stays available
  // for historical questions only. This is different from a SUPERSEDE proposal,
  // which is a relation claim and may be wrong.
  if (OLD_LIFECYCLES.has(status) && !supersededBy.length) {
    return out("successor_unresolved", "lifecycle_superseded_without_successor");
  }

  // Lifecycle statuses that came from an uncommitted proposal are still only
  // proposals. Memory Ops has not passed independent acceptance for them yet.
  if (!AUTHORITATIVE_BASES.has(basis)) {
    if (markedConflict) return out("unresolved_conflict", "unresolved_conflict_proposal");
    return out("pending_evolution", "evolution_not_committed");
  }

  if (markedConflict) {
    return out("pending_evolution", "evolution_with_open_conflict");
  }

  if (!successor) return out("successor_unresolved", "successor_not_available");

  if (sameKnowledge(fact?.statement, successor?.statement)) {
    const older = evidenceRank(fact);
    const newer = evidenceRank(successor);
    if (newer > older) return out("evidence_upgrade", "same_value_stronger_evidence", { successorId: successor.id ?? null });
    return out("expression_consolidation", "same_knowledge_restated", { successorId: successor.id ?? null });
  }

  return out("knowledge_invalidation", historical ? "replaced_knowledge_historical" : "replaced_knowledge", {
    successorId: successor.id ?? null,
    successorStatement: successor?.statement ? normalizeSpace(successor.statement).slice(0, 160) : null
  });
}

export function evolutionMarker(kind) {
  if (kind === "pending_evolution") return "后端仅提出演进提案且尚未提交：旧知识仍可使用，但需核验是否已被替代";
  if (kind === "successor_unresolved") return "已知有替代断言但当前无法获取：该值是旧值，使用前核对当前状态";
  if (kind === "unresolved_conflict") return "存在未确认的冲突提案：同一属性可能有不同取值，请核对后再采用";
  if (kind === "expression_consolidation") return "该知识已被整理为等价表述：内容相同，可直接使用";
  if (kind === "evidence_upgrade") return "同一结论已有更强证据：内容相同，可直接使用";
  return null;
}
