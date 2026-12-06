/**
 * P1 ledger/visible-coverage evaluation.
 *
 * Pairs each committed injection ledger entry with the actual serialized
 * request block that was sent to the provider. This checks that the ledger's
 * tokens, need id and renderedCoverage describe content that is really visible
 * in the request, not merely metadata held in memory.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { estimateText } from "../core/tokens/estimate.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "..");
const cases = [
  {
    name: "I2",
    observation: "eval/results/p1-ablation/I2/observation.json",
    ledger: "eval/results/p1-ablation/I2/audit/injection-ledger.jsonl",
    decisions: "eval/results/p1-ablation/I2/audit/decisions.jsonl",
    expectedEntries: 2
  },
  {
    name: "I3",
    observation: "eval/results/p1-ablation/I3/observation.json",
    ledger: "eval/results/p1-ablation/I3/audit/injection-ledger.jsonl",
    decisions: "eval/results/p1-ablation/I3/audit/decisions.jsonl",
    expectedEntries: 2
  },
  {
    name: "P3-DSH",
    observation: "docs/P3_DSH_REQUEST_OBSERVATION.json",
    ledger: "docs/evidence/P3-DSH-INJECTION-LEDGER-20261206.jsonl",
    decisions: "docs/evidence/P3-DSH-AUDIT-DECISIONS-20261206.jsonl",
    expectedEntries: 2
  }
];

function blocksOf(scenario) {
  const blocks = [];
  for (const request of scenario.lmLRequests ?? []) {
    for (const text of request.blockTexts ?? []) blocks.push(text);
    for (const text of request.userTexts ?? []) {
      if (String(text).includes("<memory-reflex")) blocks.push(String(text));
    }
  }
  return [...new Set(blocks)];
}

const report = {
  schemaVersion: 1,
  kind: "p1-ledger-visible-coverage-v1",
  generatedAt: new Date().toISOString(),
  method: "Pair each injection_committed ledger entry to the serialized request block containing its need id; then recompute tokens with estimateText and verify every rendered statement/condition/exception is visible.",
  cases: {},
  checks: {},
  limitations: [
    "Reads a scripted DSH run with a local fixture provider; it does not call a model.",
    "Visibility means the text is present in the serialized request, not that the model used it.",
    "Token equality uses the repository estimator and is labelled estimated; it is not a provider tokenizer."
  ]
};

for (const item of cases) {
  const observation = JSON.parse(fs.readFileSync(path.join(repo, item.observation), "utf8"));
  const ledger = fs.readFileSync(path.join(repo, item.ledger), "utf8")
    .split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
  const committed = ledger.filter((entry) => entry.kind === "injection_committed");
  const decisions = fs.readFileSync(path.join(repo, item.decisions), "utf8")
    .split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
  const entries = [];
  for (const entry of committed) {
    let found = null;
    let block = null;
    for (const scenario of observation.scenarios ?? []) {
      for (const text of blocksOf(scenario)) {
        if (text.includes(entry.needId)) {
          found = scenario;
          block = text;
          break;
        }
      }
      if (block) break;
    }
    const factChecks = (entry.facts ?? []).map((fact) => {
      const coverage = fact.renderedCoverage ?? null;
      return {
        nativeId: fact.nativeId ?? fact.id ?? null,
        coveragePresent: Boolean(coverage),
        statementVisible: Boolean(coverage?.statementVisible) ? String(block ?? "").includes(fact.statement) : null,
        conditionsVisible: (coverage?.conditions ?? []).map((condition) => String(block ?? "").includes(condition)),
        exceptionsVisible: (coverage?.exceptions ?? []).map((exception) => String(block ?? "").includes(exception)),
        conditionCount: (coverage?.conditions ?? []).length,
        exceptionCount: (coverage?.exceptions ?? []).length
      };
    });
    const txnEvents = decisions.filter((event) => event.txn === entry.txnId);
    const lifecycle = {
      prepared: txnEvents.some((event) => event.kind === "txn_prepared"),
      submitted: txnEvents.some((event) => event.kind === "txn_submitted"),
      persisted: txnEvents.some((event) => event.kind === "txn_persisted" && event.seq === entry.seq && event.messageId === entry.messageId)
    };
    entries.push({
      needId: entry.needId,
      txnId: entry.txnId,
      lifecycle,
      messageId: entry.messageId,
      sessionId: entry.sessionId,
      seq: entry.seq,
      ledgerTokens: entry.tokens,
      estimatedTokens: block ? estimateText(block) : null,
      tokensMatch: Boolean(block) && entry.tokens === estimateText(block),
      blockFound: Boolean(block),
      scenario: found?.name ?? null,
      sessionMatch: Boolean(found) && found.sessionId === entry.sessionId,
      seqValid: Number.isInteger(entry.seq) && entry.seq > 0,
      messageIdPresent: typeof entry.messageId === "string" && entry.messageId.startsWith("reflex-"),
      factChecks
    });
  }
  const entryChecks = entries.flatMap((entry) => [
    entry.blockFound,
    entry.sessionMatch,
    entry.seqValid,
    entry.messageIdPresent,
    entry.lifecycle.prepared && entry.lifecycle.submitted && entry.lifecycle.persisted,
    entry.tokensMatch,
    ...entry.factChecks.map((fact) =>
      fact.coveragePresent
      && fact.statementVisible !== false
      && fact.conditionsVisible.every(Boolean)
      && fact.exceptionsVisible.every(Boolean)
    )
  ]);
  const blocklessSessions = new Set(
    (observation.scenarios ?? []).filter((scenario) => blocksOf(scenario).length === 0).map((scenario) => scenario.sessionId)
  );
  const checks = {
    expected_ledger_entries: committed.length === item.expectedEntries,
    every_ledger_entry_has_visible_block: entries.every((entry) => entry.blockFound),
    every_entry_matches_its_session: entries.every((entry) => entry.sessionMatch),
    every_entry_has_seq_and_message_id: entries.every((entry) => entry.seqValid && entry.messageIdPresent),
    transaction_lifecycle_complete: entries.every((entry) => entry.lifecycle.prepared && entry.lifecycle.submitted && entry.lifecycle.persisted),
    ledger_tokens_equal_rendered_estimate: entries.every((entry) => entry.tokensMatch),
    rendered_coverage_present: entries.every((entry) => entry.factChecks.every((fact) => fact.coveragePresent)),
    rendered_statements_are_visible: entries.every((entry) => entry.factChecks.every((fact) => fact.statementVisible !== false)),
    rendered_conditions_are_visible: entries.every((entry) => entry.factChecks.every((fact) => fact.conditionsVisible.every(Boolean))),
    rendered_exceptions_are_visible: entries.every((entry) => entry.factChecks.every((fact) => fact.exceptionsVisible.every(Boolean))),
    no_ledger_for_abstained_sessions: entries.every((entry) => !blocklessSessions.has(entry.sessionId)),
    all_entry_checks: entryChecks.every(Boolean)
  };
  report.cases[item.name] = { observation: item.observation, ledger: item.ledger, decisions: item.decisions, checks, entries };
  for (const [name, value] of Object.entries(checks)) {
    report.checks[item.name + "." + name] = value;
  }
}
report.pass = Object.values(report.checks).every(Boolean);
fs.writeFileSync(path.join(repo, "docs", "P1_LEDGER_AND_VISIBLE_COVERAGE.json"), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report.checks, null, 2));
console.log("pass=" + report.pass);
if (!report.pass) process.exitCode = 1;
