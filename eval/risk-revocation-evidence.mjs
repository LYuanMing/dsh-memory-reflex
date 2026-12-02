import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { resolve, join } from "node:path";
import { decodeZstdFrames } from "./lib/session-log.mjs";

const root = resolve(import.meta.dirname, "..");
const args = new Map();
for (let i = 2; i < process.argv.length; i += 2) args.set(process.argv[i].replace(/^--/, ""), process.argv[i + 1]);
const phaseADir = resolve(args.get("a-audit"));
const phaseBDir = resolve(args.get("b-audit"));
const sessionFile = resolve(args.get("session"));
const out = resolve(args.get("out"));
const fixtureA = resolve(args.get("a-fixture"), "ksc");
const fixtureB = resolve(args.get("b-fixture"), "ksc");

function lines(dir, file) {
  const path = join(dir, file);
  if (!existsSync(path)) return [];
  return readFileSync(path, "utf8").trim().split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
}
function ksc(dir) {
  const read = (name) => {
    const value = JSON.parse(readFileSync(join(dir, name), "utf8"));
    return Array.isArray(value) ? value : value.assertions ?? value.risks ?? [];
  };
  const manifest = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8"));
  return { assertions: read("assertions.json"), risks: read("risks.json"), manifest };
}
function injectedBlock(file, seq) {
  if (!existsSync(file)) return null;
  const events = [];
  const { text } = decodeZstdFrames(readFileSync(file));
  {
    for (const line of text.split(/\r?\n/)) {
      if (!line.trim()) continue;
      try { events.push(JSON.parse(line)); } catch {}
    }
  }
  const event = events.find((e) => e.seq === seq && e.type === "user/message");
  const message = event?.data;
  const parts = Array.isArray(message?.content) ? message.content : [];
  return parts.map((p) => p.text ?? "").join("\n") || null;
}

const a = { decisions: lines(phaseADir, "decisions.jsonl"), ledger: lines(phaseADir, "injection-ledger.jsonl"), ksc: ksc(fixtureA) };
const b = { decisions: lines(phaseBDir, "decisions.jsonl"), ledger: lines(phaseBDir, "injection-ledger.jsonl"), ksc: ksc(fixtureB) };
const validityA = a.decisions.filter((x) => x.kind === "knowledge_validity");
const dropA = validityA.flatMap((x) => x.dropped ?? []);
const queryA = a.decisions.filter((x) => x.kind === "fact_api_query").at(-1) ?? null;
const decisionA = a.decisions.filter((x) => x.kind === "pre_step_decision" && x.step >= 2).at(-1) ?? null;
const validityB = b.decisions.filter((x) => x.kind === "knowledge_validity");
const dropB = validityB.flatMap((x) => x.dropped ?? []);
const decisionB = b.decisions.filter((x) => x.kind === "pre_step_decision" && x.decision === "inject").at(-1) ?? null;
const ledgerB = b.ledger.filter((x) => x.kind === "injection_committed").at(-1) ?? null;
const block = ledgerB ? injectedBlock(sessionFile, ledgerB.seq) : null;
const BLOCKING_RISK = new Set(["confirmed", "committed"]);
function blockingRisks(snapshot) {
  return snapshot.assertions.map((x) => {
    const hits = snapshot.risks.filter((r) => r.assertion_id === x.assertion_id && BLOCKING_RISK.has(r.status));
    return { id: x.assertion_id, lifecycle: x.lifecycle_status, conflict: x.conflict_status, blocked: hits.length > 0, risks: hits.map((r) => ({ type: r.risk_type, status: r.status })) };
  });
}
const riskA = blockingRisks(a.ksc).map((x) => x.blocked);
const riskB = blockingRisks(b.ksc).map((x) => x.blocked);

const checks = {
  backend_blocks_conflicting_assertions: riskA.filter(Boolean).length === 2,
  reflex_drops_both_risk_blocked: dropA.length === 2 && dropA.every((d) => d.reason === "risk_blocked"),
  no_injection_under_blocked_risk: a.ledger.length === 0 && (decisionA?.decision ?? "inject") !== "inject",
  revocation_committed: b.ksc.manifest?.commit?.summary?.committed === 1,
  conflict_resolved_after_revocation: b.ksc.assertions.every((x) => (x.conflict_status ?? "none") === "none"),
  no_blocking_risk_after_revocation: riskB.every((v) => v === false),
  canonical_injected_after_revocation: decisionB?.groups?.some((g) => g.facts.includes("asrt-81826c4aa949147a0e49")) === true,
  old_fact_not_injected: dropB.some((d) => d.fact === "asrt-4ab02422ca8ef9d4629f"),
  ledger_records_one_injection: b.ledger.filter((x) => x.kind === "injection_committed").length === 1,
  injection_block_contains_current_value: Boolean(block && block.includes("=4")),
  injection_block_omits_old_value: Boolean(block && !block.includes("=2")),
  generations_differ: (a.ksc.manifest?.generation ?? "") !== (b.ksc.manifest?.generation ?? "")
};

const evidence = {
  schemaVersion: 1,
  kind: "risk-revocation-evidence-v1",
  capturedAt: new Date().toISOString(),
  phaseA: {
    sessionId: decisionA?.sessionId ?? null,
    generation: a.ksc.manifest?.generation ?? null,
    factApiQuery: queryA,
    decision: decisionA ? { decision: decisionA.decision, candidates: decisionA.candidates, abstained: decisionA.abstained } : null,
    validityDropped: dropA,
    ledgerEntries: a.ledger.length,
    riskBlocked: blockingRisks(a.ksc)
  },
  phaseB: {
    sessionId: ledgerB?.sessionId ?? null,
    generation: b.ksc.manifest?.generation ?? null,
    commit: b.ksc.manifest?.commit ?? null,
    decision: decisionB ? { decision: decisionB.decision, groups: decisionB.groups, conditional: decisionB.validityConditional } : null,
    validityDropped: dropB,
    ledger: ledgerB,
    injectionBlock: block,
    riskBlocked: blockingRisks(b.ksc)
  },
  checks,
  passed: Object.values(checks).filter(Boolean).length,
  total: Object.keys(checks).length
};
writeFileSync(out, JSON.stringify(evidence, null, 2) + "\n");
console.log(JSON.stringify({ out, passed: evidence.passed, total: evidence.total, checks }, null, 2));
