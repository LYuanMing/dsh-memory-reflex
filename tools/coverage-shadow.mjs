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

export function loadDecisions(path) {
  if (!existsSync(path)) return [];
  if (statSync(path).isFile()) return readDecisions(path);
  const rows = [];
  for (const name of readdirSync(path)) {
    if (name !== "decisions.jsonl") continue;
    rows.push(...readDecisions(join(path, name)));
  }
  return rows;
}

if (process.argv[1]?.endsWith("coverage-shadow.mjs")) {
  const dir = process.argv[2] ?? "state/audit";
  const out = process.argv[3] ?? "eval/review/coverage-shadow.json";
  const summary = summarizeCoverageComparisons(loadDecisions(dir));
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify({ generatedAt: new Date().toISOString(), source: dir, ...summary }, null, 2) + "\n", "utf8");
  console.log(JSON.stringify({ comparisons: summary.comparisons, disagreements: summary.disagreements, out }));
}
