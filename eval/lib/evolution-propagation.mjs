function lifecycleOf(assertion) {
  return assertion?.derived_lifecycle?.lifecycle_status ?? "unknown";
}

function relationCount(assertion) {
  // KSC stores per-assertion relation ids under derived_relations and the
  // kind counts under relations_summary; either shape is authoritative here.
  const derived = assertion?.derived_relations;
  if (derived) {
    return (derived.incoming?.length ?? 0) + (derived.outgoing?.length ?? 0);
  }
  const counts = assertion?.relations_summary;
  if (!counts) return 0;
  return Object.values(counts).reduce((sum, value) => sum + Number(value ?? 0), 0);
}

/**
 * Turn one isolated Executor + Registry + KSC run into explicit propagation
 * checks. This is deliberately observation-first: a failed invariant is
 * reported as a gap, not hidden behind an aggregate score.
 */
export function summarizeEvolutionPropagation({ report, assertions = [], manifest = null } = {}) {
  const operations = report?.operations ?? [];
  const byText = assertions.map((assertion) => ({
    text: String(assertion?.claim?.text ?? ""),
    lifecycle: lifecycleOf(assertion),
    basis: assertion?.derived_lifecycle?.lifecycle_basis ?? null,
    supersededBy: assertion?.superseded_by ?? [],
    supersedes: assertion?.supersedes ?? [],
    relations: assertion?.relations?.counts ?? null,
    relationCount: relationCount(assertion)
  }));
  const marked = (needle) => byText.filter((item) => item.text.includes(needle));
  const checks = [];
  const add = (id, ok, detail) => checks.push({ id, ok: Boolean(ok), detail });

  add("operations_completed", operations.length === 3 && operations.every((op) => op.status === "completed"), operations.map((op) => op.name + ":" + op.status).join(","));
  add("no_fact_deleted", operations.every((op) => op.fact_count_after === op.fact_count_before), operations.map((op) => op.fact_count_before + "->" + op.fact_count_after).join(","));
  const finalText = Object.values(report?.final_texts ?? {}).join("\n");
  add("marks_present", finalText.includes("已合并；与 F001 重复") && finalText.includes("已合并；见") && finalText.includes("已取代；由"), "dedup/cross-dedup/supersede markers");
  add("stale_proposal_refused", report?.stale_reuse_status !== "completed", "stale_reuse_status=" + report?.stale_reuse_status);

  const superseded = marked("已取代；由");
  add("ksc_supersede_lifecycle", superseded.length === 1 && superseded[0].lifecycle === "superseded", superseded.map((a) => a.lifecycle).join(",") || "missing");
  add("ksc_successor_link", superseded.length === 1 && (superseded[0].supersededBy?.length ?? 0) > 0, superseded.length ? "superseded_by=" + JSON.stringify(superseded[0].supersededBy) : "missing");

  const dedup = marked("已合并");
  add("ksc_dedup_lifecycle", dedup.length === 2 && dedup.every((a) => a.lifecycle !== "current"), dedup.map((a) => a.lifecycle).join(",") || "missing");
  add("ksc_duplicate_relation", dedup.some((a) => a.relationCount > 0), JSON.stringify(dedup.map((a) => a.relations)));

  return {
    checks,
    observations: { superseded, dedup, allControlCycle: byText.filter((a) => a.text.includes("控制周期")) },
    ksc: {
      assertions: assertions.length,
      generation: manifest?.generation ?? null,
      assertionCount: manifest?.counts?.assertions ?? null
    }
  };
}
