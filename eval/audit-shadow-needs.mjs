import fs from "node:fs";
import path from "node:path";

const args = process.argv.slice(2);
const auditDir = args[0] ?? "D:/OpenVikingData/_work/reflex-shadow-window/audit";
const outJson = args[1] ?? "eval/results/shadow-need-audit-20261201.json";
let since = null;
let version = null;
let factsPath = "eval/snapshot-v2/facts.jsonl";
for (let i = 0; i < args.length; i += 1) {
  if (args[i] === "--since") since = args[++i];
  else if (args[i] === "--version") version = args[++i];
  else if (args[i] === "--facts") factsPath = args[++i];
}

const factById = new Map();
for (const line of fs.readFileSync(factsPath, "utf8").trim().split("\n")) {
  const fact = JSON.parse(line);
  factById.set(fact.id, fact);
}

const logs = fs.existsSync(auditDir) && fs.statSync(auditDir).isDirectory()
  ? fs.readdirSync(auditDir).filter((name) => name.startsWith("decisions.jsonl")).map((name) => path.join(auditDir, name))
  : [auditDir];
const rows = [];
for (const file of logs) {
  for (const line of fs.readFileSync(file, "utf8").split("\n")) {
    if (!line.trim()) continue;
    try { rows.push(JSON.parse(line)); } catch {}
  }
}
rows.sort((a, b) => String(a.ts).localeCompare(String(b.ts)));
const filtered = rows.filter((row) => (!since || String(row.ts) >= since) && (!version || row.codeVersion === version || row.version === version));

const admitted = filtered.filter((row) => row.kind === "need_admitted");
const decisions = filtered.filter((row) => row.kind === "pre_step_decision");
const GENERIC = /^(danger-full-access|code|LYM|TypeError|Error|这里|改回原来|准确性|Resource|子网|anchor4|research_plan|rf\.h|m14964-integration)$/i;
const focusTokens = (focus) => String(focus ?? "").toLowerCase().split(/[\s,，。；;:：/\\]+/).filter((t) => t.length >= 2);

const results = [];
for (const need of admitted) {
  const decision = decisions.find((row) => (row.needs ?? []).some((n) => n.id === need.id)) ?? null;
  const state = decision ? (decision.needs ?? []).find((n) => n.id === need.id) : null;
  const candidateIds = decision?.candidates?.find((c) => c.need === need.id)?.candidateIds ?? [];
  const candidates = candidateIds.map((id) => factById.get(id)).filter(Boolean);
  const rejected = (decision?.rejected ?? []).filter((r) => (r.need ?? "") === need.id);
  const abstained = (decision?.abstained ?? []).filter((a) => a.need === need.id);
  const focus = need.focus ?? state?.focus ?? "";
  const tokens = focusTokens(focus);
  const focusInCandidates = candidates.filter((fact) => {
    const text = String(fact.statement ?? "").toLowerCase();
    return tokens.some((token) => text.includes(token));
  });
  const reason = abstained[0]?.reason ?? (decision?.decision === "inject" ? "inject" : "no_decision");
  const genericFocus = GENERIC.test(focus);
  const potentialSelectionMiss = reason === "gap_not_covered" && candidates.length > 0 && focusInCandidates.length > 0;
  results.push({
    needId: need.id,
    ts: need.ts,
    sessionId: need.sessionId ?? decision?.sessionId ?? null,
    turn: need.turn ?? decision?.turn ?? null,
    step: need.step ?? decision?.step ?? null,
    kind: need.needKind ?? need.kind ?? state?.kind ?? null,
    gap: need.gap ?? state?.gap ?? null,
    focus,
    genericFocus,
    blocking: need.blocking ?? state?.blocking ?? null,
    stimulus: need.stimulus ?? null,
    tool: need.tool ?? null,
    question: state?.question ?? null,
    decision: decision?.decision ?? null,
    reason,
    candidateCount: candidateIds.length,
    mappedCandidates: candidates.length,
    focusInCandidates: focusInCandidates.length,
    potentialSelectionMiss,
    rejected: rejected.map((r) => ({ reason: r.reason, facts: (r.facts ?? []).slice(0, 3).map((f) => f.id ?? f) })),
    candidatePreview: candidates.slice(0, 3).map((fact) => ({
      id: fact.id,
      nativeId: fact.nativeId,
      uri: fact.uri ?? fact.sourceUri,
      statement: String(fact.statement ?? "").slice(0, 180),
      answersGap: fact.answersGap,
    })),
  });
}

const summary = {
  generatedAt: new Date().toISOString(),
  auditDir: auditDir.replaceAll("\\", "/"),
  since,
  version,
  admitted: results.length,
  reasons: results.reduce((acc, row) => { acc[row.reason] = (acc[row.reason] ?? 0) + 1; return acc; }, {}),
  genericFocus: results.filter((row) => row.genericFocus).length,
  potentialSelectionMisses: results.filter((row) => row.potentialSelectionMiss).length,
  noCandidates: results.filter((row) => row.reason === "no_candidates").length,
  gapNotCovered: results.filter((row) => row.reason === "gap_not_covered").length,
};
const payload = { schemaVersion: 1, kind: "shadow-need-audit-v1", summary, rows: results };
fs.mkdirSync(path.dirname(outJson), { recursive: true });
fs.writeFileSync(outJson, JSON.stringify(payload, null, 2) + "\n");
console.log(JSON.stringify(summary, null, 2));
