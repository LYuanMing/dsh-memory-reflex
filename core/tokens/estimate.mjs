/**
 * Conservative token estimate. The doc requires budgets to be enforced with an
 * estimator and labelled estimated:true; this never claims model-exact counts.
 */
export function estimateText(input) {
  const s = typeof input === "string" ? input : String(input ?? "");
  if (!s) return 0;
  let cjk = 0;
  let other = 0;
  for (const ch of s) {
    const cp = ch.codePointAt(0);
    if ((cp >= 0x3000 && cp <= 0x303f) || (cp >= 0x4e00 && cp <= 0x9fff) || (cp >= 0xff00 && cp <= 0xffef)) cjk++;
    else other++;
  }
  return 4 + Math.ceil(cjk * 1.1 + other / 4);
}

export function estimateParts(parts) {
  if (!Array.isArray(parts)) return 0;
  return parts.reduce((n, p) => n + estimateText(p?.text ?? p?.content ?? ""), 0);
}

export function estimateMessage(message) {
  return 8 + estimateParts(message?.content);
}

export function fitsBudget(value, limit) {
  return Number.isFinite(value) && Number.isFinite(limit) && value <= limit;
}
