import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

// Merge a held-out A run and the post-fix B run into one comparison file.
// The pre-fix B run is recorded separately as a negative control.
const root = resolve(import.meta.dirname, "..");
const aPath = resolve(root, process.env.HELDOUT_A ?? "eval/results/task-performance-heldout-ab-20261203.json");
const bPath = resolve(root, process.env.HELDOUT_B ?? "eval/results/task-performance-heldout-b-fixed-20261203.json");
const prefixPath = resolve(root, process.env.HELDOUT_PREFIX ?? "eval/results/task-performance-heldout-ab-20261203.json");
const outPath = resolve(root, process.env.HELDOUT_OUT ?? "eval/results/task-performance-heldout-20261203.json");
const a = JSON.parse(readFileSync(aPath, "utf8"));
const b = JSON.parse(readFileSync(bPath, "utf8"));
const prefix = JSON.parse(readFileSync(prefixPath, "utf8"));
const aRows = a.results.filter((r) => r.arm === "A");
const bRows = b.results.filter((r) => r.arm === "B");
const prefixB = prefix.results.filter((r) => r.arm === "B");
const results = [...aRows, ...bRows];
const percentile = (values, p) => { if (!values.length) return null; const s = [...values].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1))]; };
const summary = ["A", "B"].map((arm) => {
  const rows = results.filter((r) => r.arm === arm);
  const count = (outcome) => rows.filter((r) => r.outcome === outcome).length;
  return {
    arm, tasks: rows.length,
    success: count("success"), wrong: count("wrong"), empty: count("empty"),
    ambiguous: count("ambiguous"), failureGrounding: count("failure_grounding"),
    injectedSessions: rows.filter((r) => (r.injected ?? 0) > 0).length,
    p50DurationMs: percentile(rows.map((r) => r.durationMs), 50),
    p95DurationMs: percentile(rows.map((r) => r.durationMs), 95)
  };
});
const merged = {
  schemaVersion: 1,
  kind: "task-performance-heldout-v1",
  grader: a.grader ?? "answer-match-v2",
  model: a.model ?? "qwen3.5:4b-32k",
  cases: "eval/task-performance-heldout.json",
  labelSource: "assistant_curated",
  note: "Held-out config questions written after the E7 suite. A from the first run; B from the run after the current-effective-value grounding fix. The pre-fix B run answered 0/4 with no injection.",
  prefixB: {
    path: prefixPath,
    success: prefixB.filter((r) => r.outcome === "success").length,
    tasks: prefixB.length,
    injectedSessions: prefixB.filter((r) => (r.injected ?? 0) > 0).length
  },
  sources: { a: aPath, b: bPath },
  summary,
  results,
  generatedAt: new Date().toISOString()
};
writeFileSync(outPath, JSON.stringify(merged, null, 2) + "\n");
const md = ["# E7 held-out task performance (2026-12-03)", "", "Held-out config questions written after the E7 suite; not used to tune selection.", "", "| arm | tasks | success | wrong | empty | ambiguous | failure_grounding | injected sessions | p50 ms | p95 ms |", "|---|---|---|---|---|---|---|---|---|---|"];
for (const s of summary) md.push("| " + [s.arm, s.tasks, s.success, s.wrong, s.empty, s.ambiguous, s.failureGrounding, s.injectedSessions, s.p50DurationMs, s.p95DurationMs].join(" | ") + " |");
md.push("", "## Per task", "", "| task | arm | outcome | answer | expected | ms | injected |", "|---|---|---|---|---|---|---|");
for (const r of results) md.push("| " + [r.task, r.arm, r.outcome, JSON.stringify(String(r.answer).slice(0, 80)), r.expected, r.durationMs, r.injected ?? 0].join(" | ") + " |");
md.push("", "Pre-fix B control: " + merged.prefixB.success + "/" + merged.prefixB.tasks + " success, " + merged.prefixB.injectedSessions + " injected sessions.", "", "Label note: assistant_curated, 4 tasks, one model; a pilot, not a blind or human-reviewed benchmark.");
writeFileSync(outPath.replace(/\.json$/, ".md"), md.join("\n") + "\n");
console.log(JSON.stringify({ outPath, summary, prefixB: merged.prefixB }, null, 2));
