import { normalizeStatement } from "./hash.mjs";

export const clip = (v, max = 400) => {
  const s = typeof v === "string" ? v : JSON.stringify(v);
  if (!s) return "";
  return s.length > max ? s.slice(0, max) + "…" : s;
};

export function normalizeSpace(input) {
  return String(input ?? "").replace(/[\s\u3000]+/g, " ").trim();
}

const NEGATION = /(尚未|未能|未(?!来)|未证实|未验证|不能|不得|不应|没有|并非|不是|不|no|not|never|without|except|unless)/i;
const HEDGE = /(可能|也许|据称|据说|推测|大约|尚未|待验证|未独立核验)/;
const CONDITION = /(如果|若|当|在.*情况下|前提|仅当|只有|unless|if|when|provided)/i;
const EXCEPTION = /(除.*外|除了|例外|except|except for|unless)/i;

export function detectNegation(text) {
  // "不变/未变/保持不变" asserts continuity, not negation of the claim.
  const cleaned = String(text ?? "").replace(/(?:保持不变|维持不变|不变|未变|没有变化|无变化)/g, " ");
  return NEGATION.test(cleaned);
}
export function detectHedge(text) {
  return HEDGE.test(String(text ?? ""));
}
export function detectCondition(text) {
  return CONDITION.test(String(text ?? ""));
}
export function detectException(text) {
  return EXCEPTION.test(String(text ?? ""));
}

export function splitTags(input) {
  return String(input ?? "")
    .split(/[；;、,，/|]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function jaccardBigrams(a, b) {
  const grams = (s) => {
    const t = normalizeStatement(s).replace(/ /g, "");
    const out = new Set();
    for (let i = 0; i < t.length - 1; i++) out.add(t.slice(i, i + 2));
    if (!out.size && t) out.add(t);
    return out;
  };
  const A = grams(a);
  const B = grams(b);
  if (!A.size || !B.size) return 0;
  let inter = 0;
  for (const g of A) if (B.has(g)) inter++;
  return inter / (A.size + B.size - inter);
}

export function truncateAtBoundary(text, maxChars) {
  const s = String(text ?? "");
  if (s.length <= maxChars) return s;
  const cut = s.slice(0, maxChars);
  const idx = Math.max(cut.lastIndexOf("\n"), cut.lastIndexOf("。"), cut.lastIndexOf("；"), cut.lastIndexOf(". "));
  return (idx > maxChars * 0.6 ? cut.slice(0, idx + 1) : cut).trimEnd();
}


/** Overlap coefficient over character bigrams: robust when one side is short. */
export function bigramContainment(a, b) {
  const grams = (s) => {
    const x = normalizeSpace(s).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
    const out = new Set();
    for (let i = 0; i + 1 < x.length; i++) out.add(x.slice(i, i + 2));
    return out;
  };
  const A = grams(a), B = grams(b);
  if (!A.size || !B.size) return 0;
  let hit = 0;
  for (const g of A) if (B.has(g)) hit++;
  return hit / Math.min(A.size, B.size);
}

/**
 * A tool result is a failure only when the failure marker is at the start of a
 * line near the top of the output. Matching "error" anywhere turned file reads,
 * diffs and documentation that merely mention errors into recovery needs.
 */
export function looksLikeFailure(text, head = 400) {
  const s = String(text ?? "").slice(0, head);
  return /(^|\n)\s*(\[stderr\]|\[error\]|traceback|exception\b|fatal\b|error:|failed\b|verification failed\b|npm err!|access denied|permission denied|timed out|timeout\b|enoent|eacces|\[?exit code:?\s*[1-9])/i.test(s);
}
