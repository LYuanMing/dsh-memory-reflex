function byText(assertions, needle) {
  return assertions.filter((a) => (a.source_facts ?? []).some((f) =>
    String(f.original_text ?? "").includes(needle)));
}

/**
 * Summarize the automatic-consolidation probe. Kept pure so the checks can be
 * regression-tested without running Python or touching a fixture.
 */
export function summarizeAutoConsolidation({ probe, assertions = [], relations = [] }) {
  const canon = byText(assertions, "控制周期为 137");
  const queue = byText(assertions, "队列长度为 32");
  const conditionA = byText(assertions, "温度 25°C");
  const conditionB = byText(assertions, "温度 -20°C");
  const completed = (probe.executed ?? []).filter((x) => x.status === "completed");
  const statusCounts = (probe.executed ?? []).reduce((m, x) => {
    m[x.status] = (m[x.status] ?? 0) + 1;
    return m;
  }, {});
  const checks = {
    converged_and_stopped: (probe.rounds?.length ?? 0) >= 2 && probe.rounds.at(-1).stop !== "executed",
    no_fact_deleted: probe.fact_count_before?.["alpha.md"] === probe.fact_count_after?.["alpha.md"]
      && probe.fact_count_before?.["beta.md"] === probe.fact_count_after?.["beta.md"],
    duplicate_work_completed: completed.filter((x) => x.operation === "CROSS_TOPIC_DEDUP").length === 3,
    stale_proposals_retried: (probe.executed ?? []).some((x) => x.status === "refused_stale") && completed.length === 3,
    noop_proposals_stop_loop: (probe.executed ?? []).some((x) => x.status === "noop"),
    conditions_preserved: String(probe.final_texts?.["alpha.md"] ?? "").includes("温度 25°C 时唤醒耗时 460 µs")
      && String(probe.final_texts?.["beta.md"] ?? "").includes("温度 -20°C 时唤醒耗时 980 µs")
      && !/F003 \[[^\]]*已合并[^\]]*\].*温度 25°C/s.test(String(probe.final_texts?.["alpha.md"] ?? ""))
      && !/F002 \[[^\]]*已合并[^\]]*\].*温度 -20°C/s.test(String(probe.final_texts?.["beta.md"] ?? "")),
    canonical_stays_current: canon.some((a) => a.lifecycle_status === "unknown" && (a.superseded_by ?? []).length === 0),
    duplicate_marked_superseded: canon.some((a) => a.lifecycle_status === "superseded" && (a.superseded_by ?? []).length > 0),
    queue_canonical_current: queue.some((a) => a.lifecycle_status === "unknown" && (a.superseded_by ?? []).length === 0),
    queue_duplicate_superseded: queue.some((a) => a.lifecycle_status === "superseded" && (a.superseded_by ?? []).length > 0),
    condition_assertions_not_related: conditionA.every((a) => (a.superseded_by ?? []).length === 0)
      && conditionB.every((a) => (a.superseded_by ?? []).length === 0),
    supersede_relations_committed: relations.filter((r) => r.relation_type === "SUPERSEDE" && r.status === "committed").length >= 2
  };
  return { checks, statusCounts, completed, counts: { canon: canon.length, queue: queue.length, conditionA: conditionA.length, conditionB: conditionB.length } };
}
