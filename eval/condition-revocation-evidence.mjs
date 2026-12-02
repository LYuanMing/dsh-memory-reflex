import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { resolve, join } from "node:path";
import { decodeZstdFrames } from "./lib/session-log.mjs";
import { conditionRevoked } from "../core/select/applicability.mjs";

const args = new Map();
for (let i = 2; i < process.argv.length; i += 2) args.set(process.argv[i].replace(/^--/, ""), process.argv[i + 1]);
const auditDir = resolve(args.get("audit"));
const sessionFile = resolve(args.get("session"));
const factsFile = resolve(args.get("facts"));
const prompt = args.get("prompt");
const out = resolve(args.get("out"));

function lines(dir, file) {
  const path = join(dir, file);
  if (!existsSync(path)) return [];
  return readFileSync(path, "utf8").trim().split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
}
const decisions = lines(auditDir, "decisions.jsonl");
const ledger = lines(auditDir, "injection-ledger.jsonl");
const admitted = decisions.filter((x) => x.kind === "need_admitted");
const recall = decisions.filter((x) => x.kind === "recall_ready" || x.kind === "async_recall_ready").at(-1) ?? null;
const step2 = decisions.filter((x) => x.kind === "pre_step_decision" && x.step >= 2).at(-1) ?? null;
const rejectedEntry = step2?.abstained?.flatMap((a) => a.rejected ?? []) ?? [];
const details = rejectedEntry.flatMap((r) => r.details ?? []);
const closed = step2?.abstained?.flatMap((a) => a.rejected ?? []).map((r) => r.seedIds) ?? [];
const sourceText = readFileSync(factsFile, "utf8");
const factBlock = sourceText.split(/\r?\n/).find((line) => line.startsWith("- F001")) ?? null;

const checks = {
  fact_has_condition: /条件[：:]\s*启用 VLM/.test(sourceText),
  task_text_negates_condition: conditionRevoked("启用 VLM", prompt),
  need_admitted: admitted.length === 1,
  recall_returned_fact: Boolean(recall && Number(recall.facts ?? 0) >= 1 && (step2?.candidates ?? []).some((c) => (c.candidateIds ?? []).length > 0)),
  candidate_ids_present: (closed.flat?.() ?? []).length > 0,
  decision_abstain: step2?.decision === "abstain",
  reason_not_applicable: (step2?.abstained ?? []).every((a) => a.reason === "not_applicable") && step2?.abstained?.length === 1,
  detail_condition_negated: details.some((d) => d.reason === "condition_negated"),
  no_injection: ledger.length === 0,
  no_prepared_transaction: !decisions.some((x) => x.kind === "txn_prepared")
};

const result = {
  probe: "condition-revoked",
  generatedAt: new Date().toISOString(),
  prompt,
  sessionId: step2?.sessionId ?? decisions.find((x) => x.sessionId)?.sessionId ?? null,
  auditDir,
  sourceFactLine: factBlock,
  condition: "启用 VLM",
  recall: recall ? { kind: recall.kind, facts: recall.facts ?? null, stepAtReady: recall.stepAtReady ?? null } : null,
  admitted: admitted.map((x) => ({ need: x.id ?? x.need, stimulus: x.stimulus, kind: x.kind, gap: x.gap })),
  step: step2 ? { step: step2.step, decision: step2.decision, abstained: step2.abstained, candidates: step2.candidates, validityRejected: step2.validityRejected ?? [] } : null,
  ledgerRows: ledger.length,
  checks,
  passed: Object.values(checks).every(Boolean)
};
writeFileSync(out, JSON.stringify(result, null, 2) + "\n", "utf8");
console.log(JSON.stringify({ passed: result.passed, checks }, null, 2));
if (!result.passed) process.exit(1);
