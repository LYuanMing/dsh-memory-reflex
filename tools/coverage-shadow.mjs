import { readFileSync, existsSync, readdirSync, statSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";

/**
 * Aggregate shadow coverage comparisons (m09221). Disagreement rows are the
 * priority review samples: same need, same candidates, different coverage rule.
 */
export function summarizeCoverageComparisons(rows) {
  const comparisons = rows.filter((r) => r.kind === "coverage_comparison");
  const byMode = new Map();
  const disagreements = [];
  for (const row of comparisons) {
    for (const result of row.results ?? []) {
      if (result.status !== "ok") continue;
      const entry = byMode.get(result.mode) ?? { mode: result.mode, decisions: { inject: 0, abstain: 0 }, facts: 0, tokens: 0 };
      entry.decisions[result.decision] = (entry.decisions[result.decision] ?? 0) + 1;
      entry.facts += (result.groups ?? []).reduce((n, g) => n + (g.facts?.length ?? 0), 0);
      entry.tokens += result.tokens ?? 0;
      byMode.set(result.mode, entry);
    }
    if (row.disagree) {
      disagreements.push({
        sessionId: row.sessionId, turn: row.turn, step: row.step,
        decisions: row.decisions,
        modes: (row.results ?? []).map((r) => ({
          mode: r.mode, status: r.status, decision: r.decision,
          facts: (r.groups ?? []).flatMap((g) => g.facts ?? []),
          tokens: r.tokens ?? 0
        }))
      });
    }
  }
  return {
    sessions: new Set(comparisons.map((r) => r.sessionId)).size,
    comparisons: comparisons.length,
    disagreements: disagreements.length,
    disagreeRate: comparisons.length ? disagreements.length / comparisons.length : null,
    byMode: [...byMode.values()],
    samples: disagreements.slice(0, 50)
  };
}

function readDecisions(file) {
  if (!existsSync(file) || !statSync(file).isFile()) return [];
  return readFileSync(file, "utf8").split("\n").filter(Boolean).map((line) => {
    try { return JSON.parse(line); } catch { return null; }
  }).filter(Boolean);
}

// A long-running desktop rotates decisions.jsonl at 8 MB. Read every segment so
// a coverage window does not silently shrink at each rotation.
export function loadDecisions(path, { since = null } = {}) {
  if (!existsSync(path)) return [];
  let rows;
  if (statSync(path).isFile()) {
    rows = readDecisions(path);
  } else {
    const files = readdirSync(path)
      .filter((name) => name === "decisions.jsonl" || name.startsWith("decisions.jsonl."))
      .sort()
      .map((name) => join(path, name));
    rows = files.flatMap(readDecisions);
  }
  if (since == null) return rows;
  const cutoff = Date.parse(since);
  if (Number.isNaN(cutoff)) throw new Error("invalid --since timestamp: " + since);
  return rows.filter((row) => row?.ts && Date.parse(row.ts) >= cutoff);
}

if (process.argv[1]?.endsWith("coverage-shadow.mjs")) {
  const args = process.argv.slice(2);
  let since = null;
  const positional = [];
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === "--since") since = args[++i];
    else if (!args[i].startsWith("--")) positional.push(args[i]);
  }
  const dir = positional[0] ?? "state/audit";
  const out = positional[1] ?? "eval/review/coverage-shadow.json";
  const summary = summarizeCoverageComparisons(loadDecisions(dir, { since }));
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify({ generatedAt: new Date().toISOString(), source: dir, since, ...summary }, null, 2) + "\n", "utf8");
  console.log(JSON.stringify({ comparisons: summary.comparisons, disagreements: summary.disagreements, out }));
}
