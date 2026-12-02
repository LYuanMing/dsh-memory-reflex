import assert from "node:assert/strict";
import test from "node:test";
import { summarizeAutoConsolidation } from "../../eval/lib/evolution-auto.mjs";

function fixture(overrides = {}) {
  const probe = {
    rounds: [{ stop: "executed" }, { stop: "executed" }, { stop: "no_progress" }],
    executed: [
      { operation: "CROSS_TOPIC_DEDUP", status: "completed" },
      { operation: "CROSS_TOPIC_DEDUP", status: "completed" },
      { operation: "CROSS_TOPIC_DEDUP", status: "refused_stale" },
      { operation: "CROSS_TOPIC_DEDUP", status: "completed" },
      { operation: "CROSS_TOPIC_DEDUP", status: "noop" },
      { operation: "CROSS_TOPIC_DEDUP", status: "noop" }
    ],
    fact_count_before: { "alpha.md": 4, "beta.md": 3 },
    fact_count_after: { "alpha.md": 4, "beta.md": 3 },
    final_texts: {
      "alpha.md": "F001 控制周期为 137 ms\nF003 [观察] 温度 25°C 时唤醒耗时 460 µs",
      "beta.md": "F001 [观察；已合并；见 alpha.md#F001] 控制周期为 137 ms\nF002 [观察] 温度 -20°C 时唤醒耗时 980 µs"
    }
  };
  const row = (text, lifecycle, supersededBy = []) => ({
    lifecycle_status: lifecycle,
    superseded_by: supersededBy,
    source_facts: [{ original_text: text }]
  });
  const assertions = [
    row("F001 控制周期为 137 ms", "unknown"),
    row("F001 控制周期为 137 ms", "superseded", ["asrt-canon"]),
    row("F004 队列长度为 32", "unknown"),
    row("F003 队列长度为 32", "superseded", ["asrt-canon"]),
    row("F003 温度 25°C 时唤醒耗时 460 µs", "unknown"),
    row("F002 温度 -20°C 时唤醒耗时 980 µs", "unknown")
  ];
  const relations = [{ relation_type: "SUPERSEDE", status: "committed" }, { relation_type: "SUPERSEDE", status: "committed" }];
  return { probe, assertions, relations, ...overrides };
}

test("automatic consolidation passes every invariant", () => {
  const s = summarizeAutoConsolidation(fixture());
  for (const [name, ok] of Object.entries(s.checks)) assert.equal(ok, true, name);
  assert.deepEqual(s.statusCounts, { completed: 3, refused_stale: 1, noop: 2 });
});

test("a merged condition fact fails the preservation checks", () => {
  const f = fixture();
  f.probe.final_texts["alpha.md"] = "F003 [观察；已合并；见 beta.md#F002] 温度 25°C 时唤醒耗时 460 µs";
  f.assertions[4].superseded_by = ["asrt-canon"];
  const s = summarizeAutoConsolidation(f);
  assert.equal(s.checks.conditions_preserved, false);
  assert.equal(s.checks.condition_assertions_not_related, false);
});
