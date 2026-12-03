#!/usr/bin/env node
// Is the Memory Ops corrector able to act on a generic stale fact without an
// audited claim classification? This is an isolated boundary check; it never
// executes a proposal and never touches production memory.
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const PYTHON = process.env.PYTHON || "D:/OpenVikingData/venv/Scripts/python.exe";
const WORK = process.env.E8_CORRECTION_ROOT || "D:/OpenVikingData/_work/e8-correction-boundary";
const PROBE = process.env.E8_CORRECTION_PROBE || resolve(WORK, "probe.json");
const OUT = process.env.E8_CORRECTION_OUT || resolve(ROOT, "docs/evidence/E8-CORRECTION-BOUNDARY-20261203.json");

function run(args) {
  const env = { ...process.env, PYTHONPATH: process.env.PYTHONPATH || "D:/OpenVikingData", PYTHONIOENCODING: "utf-8" };
  const result = spawnSync(PYTHON, args, { cwd: ROOT, env, encoding: "utf8", timeout: 120000 });
  if (result.status !== 0) throw new Error((result.stderr || result.stdout || "python failed").slice(-2000));
  return result.stdout;
}

run([resolve(ROOT, "eval/lib/e8_correction_probe.py"), "--root", WORK, "--out", PROBE]);
const probe = JSON.parse(readFileSync(PROBE, "utf8"));
const finding = probe.auditor.finding || {};
const generic = probe.correctorGeneric.proposals || [];
const genericDecisions = probe.correctorGeneric.decisions || [];
const forced = probe.correctorForcedClassification.proposals || [];
const forcedDecisions = probe.correctorForcedClassification.decisions || [];
const forcedIssueCodes = (forcedDecisions[0]?.issues || []).map((issue) => String(issue));

const checks = {
  auditor_detected_stale_fact: probe.auditor.findings === 1 && finding.type === "STALE_FACT",
  finding_recommends_supersede: finding.proposal?.operation === "SUPERSEDE_FACT",
  finding_confidence_at_least_0_7: Number(finding.confidence || 0) >= 0.7,
  generic_corrector_flags_conflict: generic.length === 1 && generic[0].operation === "FLAG_CONFLICT",
  generic_requires_human_confirmation: generic[0]?.proposed_change?.requires_human_confirmation === true,
  generic_does_not_auto_supersede: generic.every((proposal) => proposal.operation !== "SUPERSEDE_FACT" && proposal.proposed_change?.auto_supersede !== true),
  forced_classification_abstains: forced.length === 0 && forcedDecisions.some((decision) => decision.decision === "CONSERVATION_NOT_CONSERVED"),
  conservation_identity_ambiguous: forcedIssueCodes.includes("identity_ambiguous"),
  conservation_claim_unchanged: forcedIssueCodes.includes("affected_claim_unchanged"),
  no_memory_files_changed: probe.filesUnchanged === true,
  isolated_namespace_only: String(probe.namespace || "").startsWith("viking://user/topic-verify/"),
};
const failed = Object.entries(checks).filter(([, ok]) => !ok).map(([id]) => id);
const report = {
  schema: "e8-correction-boundary-v1",
  generatedAt: new Date().toISOString(),
  status: failed.length ? "boundary-check-failed" : "correction-not-operational-for-generic-prose",
  namespace: probe.namespace,
  fixture: { oldFact: probe.oldFact, newFact: probe.newFact },
  auditor: { findings: probe.auditor.findings, type: finding.type, subtype: finding.subtype, confidence: finding.confidence, operation: finding.proposal?.operation, replacement: finding.proposal?.proposed_change?.replacement },
  corrector: {
    generic: generic.map((proposal) => ({ operation: proposal.operation, requiresReview: proposal.requires_review, proposedChange: proposal.proposed_change, reason: proposal.reason })),
    genericDecisions,
    forcedClassification: forced.map((proposal) => ({ operation: proposal.operation, requiresReview: proposal.requires_review, proposedChange: proposal.proposed_change })),
    forcedDecisions,
  },
  checks,
  failed,
  conclusion: "The Auditor finds a high-confidence newer contradiction and recommends SUPERSEDE_FACT, but the Corrector refuses to auto-supersede generic prose: it emits FLAG_CONFLICT requiring human confirmation. Even when an audited partial classification is injected, the KSC conservation gate abstains with identity_ambiguous / affected_claim_unchanged because the prose cannot be projected into atomic claims. No memory file was changed.",
  limitations: [
    "Synthetic two-topic fixture, one fact pair, DeterministicJudge; not production data.",
    "The forced classification is an evaluation injection, not an audited production decision.",
    "No proposal was executed; registry, KSC and Fact API propagation were not exercised.",
    "Structured atomic-claim facts may conserve; this probe does not test that shape.",
    "No production behaviour was changed; this records a boundary, not a fix.",
  ],
};
mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify({ status: report.status, checks: Object.keys(checks).length, failed, out: OUT }, null, 1));
