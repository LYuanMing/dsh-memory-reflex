import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const input = resolve(root, process.argv[2] ?? join("eval", "results", "task-performance-ab-20261201.json"));
const outPath = input.replace(/\.json$/, ".md");
const data = JSON.parse(readFileSync(input, "utf8"));
const results = data.results ?? [];
const percentile = (values, p) => { if (!values.length) return null; const s = [...values].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1))]; };
const numeric = (v) => { const m = String(v ?? "").replace(/,/g, "").match(/-?\d+(?:\.\d+)?/g); return m ? m.map(Number) : []; };
for (const r of results) {
  const expected = numeric(r.expected);
  if (!expected.length) continue;
  const seen = numeric(r.answer);
  const hit = expected.some((e) => seen.some((v) => Math.abs(v - e) < 1e-9));
  if (!hit) continue;
  if (r.outcome === "wrong" || r.outcome === "empty") r.outcome = "success";
  else if (r.outcome === "failure_grounding") r.outcome = "unexpected_success";
}
const arms = [...new Set(results.map((r) => r.arm))];
const summary = arms.map((arm) => {
  const rows = results.filter((r) => r.arm === arm);
  const count = (outcome) => rows.filter((r) => r.outcome === outcome).length;
  return {
    arm, tasks: rows.length,
    success: count("success"), wrong: count("wrong"), empty: count("empty"),
    ambiguous: count("ambiguous"), failureGrounding: count("failure_grounding"), unexpectedSuccess: count("unexpected_success"),
    statusNonZero: rows.filter((r) => r.status !== 0).length,
    injectedSessions: rows.filter((r) => r.injected > 0).length,
    p50DurationMs: percentile(rows.map((r) => r.durationMs), 50),
    p95DurationMs: percentile(rows.map((r) => r.durationMs), 95)
  };
});
const lines = ["# Task Performance (E7)", "", "Generated from " + input + ".", "", "| arm | tasks | success | wrong | empty | ambiguous | failure_grounding | unexpected_success | non-zero exit | injected sessions | p50 ms | p95 ms |", "|---|---|---|---|---|---|---|---|---|---|---|---|"];
for (const s of summary) lines.push("| " + [s.arm, s.tasks, s.success, s.wrong, s.empty, s.ambiguous, s.failureGrounding, s.unexpectedSuccess, s.statusNonZero, s.injectedSessions, s.p50DurationMs, s.p95DurationMs].join(" | ") + " |");
lines.push("", "## Per task", "", "| task | arm | outcome | answer | expected | ms | injected |", "|---|---|---|---|---|---|---|");
for (const r of results) lines.push("| " + [r.task, r.arm, r.outcome, JSON.stringify(String(r.answer).slice(0, 60)), r.expected, r.durationMs, r.injected ?? 0].join(" | ") + " |");
lines.push("", "Label note: T3/T4 are ambiguous by audit, T6 is a grounding failure case; only success/wrong are task-success evidence. This is a pilot, not a blind or human-reviewed benchmark.");
writeFileSync(outPath, lines.join("\n") + "\n");
console.log(JSON.stringify({ outPath, summary }, null, 2));
