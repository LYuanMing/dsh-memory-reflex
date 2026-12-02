// Evaluation-only corpus filter. It never deletes or rewrites production
// topics; it prevents the evaluation harness from counting topics that were
// created by the evaluation itself (reviews, score reports, benchmarks).
const DEFAULT_PATTERNS = [
  /coverage-external-review/i,
  /tier2-quality-eval/i,
  /evaluation-report/i,
  /coverage-comparison/i,
  /coverage-review/i,
  /review-score/i,
  /answers\.(?:human|external|coverage)/i,
  /task-performance-(?:e7|heldout)/i,
  /(?:need|context|memory-gain|binding)-benchmark/i
];

export function evalTopicPatterns(env = process.env) {
  const extra = String(env.EVAL_EXCLUDE_TOPIC_PATTERNS ?? "")
    .split(",").map((s) => s.trim()).filter(Boolean)
    .map((s) => new RegExp(s, "i"));
  return [...DEFAULT_PATTERNS, ...extra];
}

export function isEvalDerivedTopic(uri, patterns = evalTopicPatterns()) {
  const text = String(uri ?? "");
  return patterns.some((re) => re.test(text));
}

export function filterEvalTopics(items, { patterns = evalTopicPatterns() } = {}) {
  const kept = [];
  const excluded = [];
  for (const item of items ?? []) {
    if (isEvalDerivedTopic(item?.uri ?? "", patterns)) excluded.push(String(item?.uri ?? ""));
    else kept.push(item);
  }
  return { items: kept, excluded };
}
