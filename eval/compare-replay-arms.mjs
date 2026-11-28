import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const arms = [
  ["A", "workload-replay-v9armA", "no DecisionFrame, arrival order (64 cap)"],
  ["B", "workload-replay-v9armB", "fact ranking, no DecisionFrame"],
  ["C", "workload-replay-v9armC", "DecisionFrame, arrival order (64 cap)"],
  ["D", "workload-replay-v9armD2", "DecisionFrame + Provisional Recall"],
  ["F", "workload-replay-v9armF2", "DecisionFrame + ranking + provisional"],
  ["F-NO-FRAME", "workload-replay-v9armFNOFRAME", "F minus DecisionFrame"],
  ["F-NO-RANK", "workload-replay-v9armFNORANK", "F minus fact ranking"],
  ["F-NO-PROVISIONAL", "workload-replay-v9armFNOPROVISIONAL", "F minus provisional"]
];
const rows = [];
for (const [arm, file, definition] of arms) {
  const j = JSON.parse(readFileSync(resolve(root, "eval", "results", file + ".json"), "utf8"));
  const provisional = (j.samples ?? []).filter((s) => s.rule === "P1").length;
  rows.push({
    arm, definition, sessions: j.totals.sessions, admitted: j.totals.admitted,
    inject: j.totals.decisions.inject, abstain: j.totals.decisions.abstain,
    tokens: j.totals.injectedTokens, silent: j.totals.silentSteps ?? null,
    byRule: j.byRule, gate: j.gateReasons,
    latencyP50: j.latency?.p50 ?? null, latencyP95: j.latency?.p95 ?? null,
    provisionalHits: provisional, source: "eval/results/" + file + ".json"
  });
}
const out = { generatedAt: new Date().toISOString(), sessions: rows[0]?.sessions ?? 0, rows, note: "same 24 historical sessions; one-shot need->find; no model, no injection, no labels; Tier2 is not exercised" };
mkdirSync(resolve(root, "eval", "results"), { recursive: true });
writeFileSync(resolve(root, "eval", "results", "replay-arms.json"), JSON.stringify(out, null, 2) + "\n");
const lines = ["# 24-session mechanism arms", "", "Same " + out.sessions + " sessions; counterfactual replay; no model and no injection.", "", "| arm | definition | admitted | inject | tokens | R13 | R5 | p50/p95 ms |", "|---|---|---:|---:|---:|---:|---:|---|"];
for (const r of rows) lines.push("| " + r.arm + " | " + r.definition + " | " + r.admitted + " | " + r.inject + " | " + r.tokens + " | " + (r.byRule.R13 ?? 0) + " | " + (r.byRule.R5 ?? 0) + " | " + (r.latencyP50 ?? "-") + "/" + (r.latencyP95 ?? "-") + " |");
lines.push("", "Provisional hits: " + rows.map((r) => r.arm + "=" + r.provisionalHits).join(", ") + ".");
lines.push("Tier2 is disabled in every arm: this replay has no model endpoint and does not call one.");
writeFileSync(resolve(root, "eval", "results", "replay-arms.md"), lines.join("\n") + "\n");
console.log(JSON.stringify(out.rows.map((r) => ({ arm: r.arm, admitted: r.admitted, inject: r.inject, tokens: r.tokens, r13: r.byRule.R13 ?? 0 })), null, 1));
