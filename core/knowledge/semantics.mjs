import { normalizeStatement } from "../util/hash.mjs";
import { normalizeSpace, bigramContainment } from "../util/text.mjs";

/**
 * Conservative, deterministic semantic guards shared by applicability and
 * Knowledge Delta.
 *
 * Text containment and bigram similarity are evidence that a claim was
 * *mentioned*, not proof that it is true in the current context. These helpers
 * keep that distinction explicit: a claim is visible only when its normalized
 * text appears without an external negation/correction, and numeric or
 * modality direction does not point the other way. Anything less certain is
 * reported as a clue and left to potential/unknown or a semantic model.
 */

const NEGATION = /(不是|并非|尚未|还未|未曾|没有|不能|不得|不应|不算|不成立|不适用|错误|false|not\b|never\b|without\b|no longer|撤销|作废|已失效)/i;
const CORRECTION = /(然而|但是|但|不过|相反|反而|实际上不是|instead|rather|contrary)/i;
const HISTORICAL = /(历史|曾经|此前|之前|过去|旧版|旧值|曾\b|previously|historic)/i;
const CURRENT = /(当前|现在|目前|实测|实际|已经|已加载|正在|current|now|actually|loaded)/i;
const SUGGESTION = /(建议|推荐|可以考虑|方案|拟|计划|应当|应该|suggested|recommended|proposed)/i;
const ACTUAL = /(实际|已加载|当前值|实测|实际值|actual|loaded|observed)/i;

function compact(text) {
  return normalizeStatement(String(text ?? ""));
}

function numbers(text) {
  return (String(text ?? "").match(/-?\d+(?:\.\d+)?/g) ?? []).map((n) => String(Number(n)));
}

function anyMarkerOutsideClaim(hay, claim, marker, radius = 28) {
  const source = String(hay ?? "");
  const needle = String(claim ?? "");
  if (!source || !needle) return false;
  const start = source.indexOf(needle);
  if (start < 0) return false;
  const before = source.slice(Math.max(0, start - radius), start);
  const after = source.slice(start + needle.length, start + needle.length + Math.min(12, radius));
  return marker.test(before) || marker.test(after);
}

function directionMismatch(hay, claim) {
  const source = String(hay ?? "");
  const needle = String(claim ?? "");
  const start = source.indexOf(needle);
  if (start < 0) return false;
  const before = source.slice(Math.max(0, start - 36), start);
  const after = source.slice(start + needle.length, start + needle.length + 24);
  const context = before + " " + after;
  if (SUGGESTION.test(needle) && ACTUAL.test(context) && !ACTUAL.test(needle)) return "suggestion_vs_actual";
  if (ACTUAL.test(needle) && SUGGESTION.test(context) && !SUGGESTION.test(needle)) return "actual_vs_suggestion";
  if (HISTORICAL.test(needle) && CURRENT.test(context) && !CURRENT.test(needle)) return "historical_vs_current";
  if (CURRENT.test(needle) && HISTORICAL.test(context) && !HISTORICAL.test(needle)) return "current_vs_historical";
  return null;
}

/**
 * @returns {{visible:boolean, exact:boolean, similarity:number, negated:boolean,
 *   correction:boolean, direction:string|null, numbers:string[]}}
 */
export function claimVisibility({ visibleText = "", claim = "", similarityThreshold = 0.65 } = {}) {
  const source = String(visibleText ?? "");
  const target = String(claim ?? "");
  const compactSource = compact(source);
  const compactTarget = compact(target);
  const exact = Boolean(compactTarget) && compactSource.includes(compactTarget);
  const similarity = exact ? 1 : bigramContainment(source, target);
  const negated = exact && anyMarkerOutsideClaim(source, target, NEGATION);
  const correction = exact && anyMarkerOutsideClaim(source, target, CORRECTION);
  const direction = exact ? directionMismatch(source, target) : null;
  return {
    visible: exact && !negated && !correction && !direction,
    exact,
    similarity: Number(similarity.toFixed(3)),
    negated,
    correction,
    direction,
    mentioned: exact || similarity >= similarityThreshold,
    numbers: numbers(target)
  };
}

export function claimMentioned({ visibleText = "", claim = "", similarityThreshold = 0.55 } = {}) {
  const result = claimVisibility({ visibleText, claim, similarityThreshold });
  return result.mentioned;
}

/**
 * A visible value is not sufficient when the surrounding text asserts a
 * different value for the same attribute. Exact claim visibility normally
 * already carries the same number, so this is used for clue-only comparisons.
 */
export function numericDirectionMismatch(a, b) {
  const left = numbers(a), right = numbers(b);
  if (!left.length || !right.length) return false;
  return left.some((n) => !right.includes(n)) || right.some((n) => !left.includes(n));
}
