import test from "node:test";
import assert from "node:assert/strict";
import { summarizeEvolutionPropagation } from "../../eval/lib/evolution-propagation.mjs";

function assertion(text, lifecycle, supersededBy = [], relations = null) {
  return {
    claim: { text },
    derived_lifecycle: { lifecycle_status: lifecycle, lifecycle_basis: "explicit_authoritative" },
    superseded_by: supersededBy,
    supersedes: [],
    derived_relations: relations
      ? { incoming: Array.from({ length: relations.counts?.incoming ?? 0 }, (_, i) => "rel-in-" + i), outgoing: Array.from({ length: relations.counts?.outgoing ?? 0 }, (_, i) => "rel-out-" + i) }
      : null,
    relations_summary: relations?.counts ?? null
  };
}

const report = {
  operations: [
    { name: "same-topic dedup", status: "completed", fact_count_before: 3, fact_count_after: 3 },
    { name: "cross-topic dedup", status: "completed", fact_count_before: 2, fact_count_after: 2 },
    { name: "same-subject supersede", status: "completed", fact_count_before: 3, fact_count_after: 3 }
  ],
  stale_reuse_status: "idempotent_existing",
  final_texts: {
    "alpha.md": "控制周期为 137 ms。 [已合并；与 F001 重复]\n控制周期为 137 ms。 [已取代；由 beta#F002 取代]",
    "beta.md": "控制周期为 137 ms。 [已合并；见 alpha#F001]\n控制周期为 200 ms。"
  }
};

const goodAssertions = [
  assertion("控制周期为 137 ms。 [已取代；由 beta#F002 取代]", "superseded", ["asrt-new"]),
  assertion("控制周期为 137 ms。 [已合并；与 F001 重复]", "superseded", [], { counts: { incoming: 1, outgoing: 0 } }),
  assertion("控制周期为 137 ms。 [已合并；见 alpha#F001]", "superseded", [], { counts: { incoming: 1, outgoing: 0 } }),
  assertion("控制周期为 200 ms。", "current")
];

test("propagation checks pass when KSC links successors and dedup marks", () => {
  const out = summarizeEvolutionPropagation({ report, assertions: goodAssertions, manifest: { generation: "g", counts: { assertions: 4 } } });
  assert.equal(out.checks.every((c) => c.ok), true, JSON.stringify(out.checks));
  assert.equal(out.ksc.generation, "g");
  assert.equal(out.observations.dedup.length, 2);
});

test("propagation checks expose current dedup facts and missing successors", () => {
  const badAssertions = [
    assertion("控制周期为 137 ms。 [已取代；由 beta#F002 取代]", "superseded", []),
    assertion("控制周期为 137 ms。 [已合并；与 F001 重复]", "current"),
    assertion("控制周期为 137 ms。 [已合并；见 alpha#F001]", "current"),
    assertion("控制周期为 200 ms。", "current")
  ];
  const out = summarizeEvolutionPropagation({ report, assertions: badAssertions });
  const byId = Object.fromEntries(out.checks.map((c) => [c.id, c.ok]));
  assert.equal(byId.operations_completed, true);
  assert.equal(byId.no_fact_deleted, true);
  assert.equal(byId.marks_present, true);
  assert.equal(byId.stale_proposal_refused, true);
  assert.equal(byId.ksc_supersede_lifecycle, true);
  assert.equal(byId.ksc_successor_link, false);
  assert.equal(byId.ksc_dedup_lifecycle, false);
  assert.equal(byId.ksc_duplicate_relation, false);
});
