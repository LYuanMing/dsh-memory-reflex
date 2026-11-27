import { detectException, detectHedge, detectNegation } from "../util/text.mjs";
import { normalizeStatement } from "../util/hash.mjs";

/**
 * D-003: span match is necessary but not sufficient. We check support polarity,
 * uncertainty/negation, conditions, exceptions and evidence status before an
 * extracted claim may enter the candidate pool.
 */
export function verifyExtraction({ claim, sourceText, spanStart, spanEnd, conditions = [], exceptions = [], evidenceStatus }) {
  const src = String(sourceText ?? "");
  const statement = String(claim ?? "");
  if (!statement.trim()) return { ok: false, reason: "empty_claim" };
  if (!evidenceStatus) return { ok: false, reason: "missing_evidence_status" };

  if (Number.isInteger(spanStart) && Number.isInteger(spanEnd)) {
    if (spanStart < 0 || spanEnd <= spanStart || spanEnd > src.length) return { ok: false, reason: "invalid_span" };
    const span = normalizeStatement(src.slice(spanStart, spanEnd));
    if (!span || !normalizeStatement(statement).includes(span.slice(0, Math.min(24, span.length)))) {
      return { ok: false, reason: "span_not_in_statement" };
    }
  }

  const srcNeg = detectNegation(src);
  const claimNeg = detectNegation(statement);
  if (srcNeg && !claimNeg) return { ok: false, reason: "polarity_lost" };
  if (!srcNeg && claimNeg && !/不|未|否/.test(src)) return { ok: false, reason: "polarity_added" };

  const srcHedge = detectHedge(src);
  const claimHedge = detectHedge(statement);
  if (srcHedge && !claimHedge) return { ok: false, reason: "uncertainty_upgraded" };

  if (detectException(src) && exceptions.length === 0) return { ok: false, reason: "exception_dropped" };
  if ((detectException(src) || /条件|前提|仅当/.test(src)) && conditions.length === 0) {
    return { ok: false, reason: "condition_dropped" };
  }

  return { ok: true, reason: null };
}
