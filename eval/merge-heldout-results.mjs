import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
const root = resolve(import.meta.dirname, "..");
const files = {
  a1: "eval/results/task-performance-heldout-ab-20261203.json",
  b1: "eval/results/task-performance-heldout-b-fixed-20261203.json",
  a2: "eval/results/task-performance-heldout2-ab-20261203.json",
  p: "eval/results/task-performance-heldout-p-20261203.json",
  d: "eval/results/task-performance-heldout-d-20261203.json",
  c: "eval/results/task-performance-heldout-c-20261203.json"
};
const load = (p) => JSON.parse(readFileSync(resolve(root, p), "utf8"));
const a1 = load(files.a1), b1 = load(files.b1), a2 = load(files.a2);
const p = load(files.p), d = load(files.d);
const c = existsSync(resolve(root, files.c)) ? load(files.c) : { results: [] };
const rows = [
  ...a1.results.filter((r) => r.arm === "A"),
  ...b1.results.filter((r) => r.arm === "B"),
  ...a2.results,
  ...p.results,
  ...d.results,
  ...c.results.filter((r) => r.arm === "C")
];
const percentile = (values, q) => { if (!values.length) return null; const s = [...values].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.max(0, Math.ceil((q / 100) * s.length) - 1))]; };
const arms = ["A", "B", "C", "D", "P"];
const summary = arms.map((arm) => {
  const rs = rows.filter((r) => r.arm === arm);
  const count = (o) => rs.filter((r) => r.outcome === o).length;
  return {
    arm, tasks: rs.length, success: count("success"), wrong: count("wrong"), empty: count("empty"),
    ambiguous: count("ambiguous"), failureGrounding: count("failure_grounding"),
    injectedSessions: rs.filter((r) => (r.injected ?? 0) > 0).length,
    p50DurationMs: percentile(rs.map((r) => r.durationMs), 50),
    p95DurationMs: percentile(rs.map((r) => r.durationMs), 95)
  };
});
const prefixB = a1.results.filter((r) => r.arm === "B");
const merged = {
  schemaVersion: 3, kind: "task-performance-heldout-v3", grader: "answer-match-v2", model: "qwen3.5:4b-32k",
  cases: "eval/task-performance-heldout.json", labelSource: "assistant_curated",
  note: "Eight held-out config questions written after the E7 suite. A/B from the earlier runs (B after the current-effective-value grounding fix). C is the official @openviking/dsh-memory-plugin 0.5.42 with autoRecall=true, autoCapture=false. D injects raw topic excerpts after every tool result; P is B plus select.knowledgeWeight 0.2.",
  prefixB: { path: files.a1, success: prefixB.filter((r) => r.outcome === "success").length, tasks: prefixB.length, injectedSessions: prefixB.filter((r) => (r.injected ?? 0) > 0).length },
  sources: { a1: files.a1, b1: files.b1, a2: files.a2, c: files.c, d: files.d, p: files.p },
  summary, results: rows, generatedAt: new Date().toISOString()
};
const out = resolve(root, "eval/results/task-performance-heldout-20261203.json");
writeFileSync(out, JSON.stringify(merged, null, 2) + "\n");
const md = ["# E7 held-out task performance (2026-12-03)", "", "Eight held-out config questions written after the E7 suite; not used to tune selection.", "", "| arm | tasks | success | wrong | empty | ambiguous | failure_grounding | injected sessions | p50 ms | p95 ms |", "|---|---|---|---|---|---|---|---|---|---|"];
for (const s of summary) md.push("| " + [s.arm, s.tasks, s.success, s.wrong, s.empty, s.ambiguous, s.failureGrounding, s.injectedSessions, s.p50DurationMs, s.p95DurationMs].join(" | ") + " |");
md.push("", "## Per task", "", "| task | arm | outcome | answer | expected | ms | injected |", "|---|---|---|---|---|---|---|");
for (const r of rows) md.push("| " + [r.task, r.arm, r.outcome, JSON.stringify(String(r.answer).slice(0, 80)), r.expected, r.durationMs, r.injected ?? 0].join(" | ") + " |");
md.push("", "Pre-fix B control on H1-H4: " + merged.prefixB.success + "/" + merged.prefixB.tasks + " success, " + merged.prefixB.injectedSessions + " injected sessions.", "", "Label note: assistant_curated, 8 tasks, one model; a pilot, not a blind or human-reviewed benchmark.");
writeFileSync(out.replace(/\.json$/, ".md"), md.join("\n") + "\n");
console.log(JSON.stringify({ summary, prefixB: merged.prefixB }, null, 2));
