export const GRADER_ID = "answer-match-v2";

function normalizeText(value) {
  return String(value ?? "").toLowerCase().replace(/[\s，,。；;：:（）()\[\]"'`]/g, "");
}

export function numbersIn(value) {
  const matches = String(value ?? "").replace(/,/g, "").match(/-?\d+(?:\.\d+)?/g);
  return matches ? matches.map(Number) : [];
}

/**
 * Match an answer against the expected value.
 * Text containment is tried first (cheap and exact for labels), then numeric
 * equivalence so "0" matches "0.0" and "3,000" matches "3000".  Numeric
 * matching only applies when the expectation itself carries a number.
 */
export function matchAnswer(answer, expected) {
  const a = normalizeText(answer);
  const e = normalizeText(expected);
  if (!a) return { match: false, rule: "none" };
  if (e && a.includes(e)) return { match: true, rule: "text" };
  const expectedNumbers = numbersIn(expected);
  if (!expectedNumbers.length) return { match: false, rule: "none" };
  const seen = numbersIn(answer);
  const hit = expectedNumbers.some((want) => seen.some((value) => Math.abs(value - want) < 1e-9));
  return hit ? { match: true, rule: "number" } : { match: false, rule: "none" };
}

/**
 * Grade one row.  ambiguous rows stay ambiguous by protocol, and a task whose
 * expectation is known to be unreachable by retrieval keeps its
 * failure_grounding label instead of turning into a spurious success.
 */
export function gradeOutcome(status, answer, expected) {
  const matched = matchAnswer(answer, expected);
  if (status === "ambiguous") return { outcome: "ambiguous", rule: matched.rule };
  if (status === "failure_grounding") return { outcome: matched.match ? "unexpected_success" : "failure_grounding", rule: matched.rule };
  if (matched.match) return { outcome: "success", rule: matched.rule };
  return { outcome: normalizeText(answer).length ? "wrong" : "empty", rule: matched.rule };
}
