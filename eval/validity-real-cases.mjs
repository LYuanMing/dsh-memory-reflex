/**
 * Real-data check for the Knowledge Validity Gate.
 *
 * Reads lifecycle-labelled facts from an isolated Fact API (read-only) and
 * runs the production gate. It does not call the LLM, write knowledge or
 * change the production registry.
 *
 * Env: FACT_API_BASE_URL, FACT_API_KEY_FILE (or FACT_API_KEY).
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { assessKnowledgeValidity, validityGate } from "../core/select/validity.mjs";

const BASE = process.env.FACT_API_BASE_URL || "http://127.0.0.1:1945";
const OUT = process.env.VALIDITY_OUT || "eval/results/validity-real-cases.json";

function key() {
  if (process.env.FACT_API_KEY) return process.env.FACT_API_KEY;
  const file = process.env.FACT_API_KEY_FILE;
  if (!file) throw new Error("FACT_API_KEY_FILE or FACT_API_KEY is required");
  return JSON.parse(readFileSync(file, "utf8"))?.tokens?.[0]?.token ?? "";
}

async function facts(status, limit) {
  const qs = new URLSearchParams({ status, limit: String(limit), include_stale: "true" });
  const response = await fetch(BASE + "/v1/facts?" + qs, { headers: { "x-api-key": key() } });
  if (!response.ok) throw new Error("facts " + status + " HTTP " + response.status);
  const payload = await response.json();
  return payload.items ?? [];
}

function asFact(record) {
  return {
    id: record.fact_uid,
    nativeId: record.local_fact_id,
    statement: record.statement,
    revision: record.revision != null ? String(record.revision) : null,
    docRevision: record.source_revision?.sha256 ?? null,
    sourceUri: record.topic_uri,
    origin: "fact-api",
    lifecycleStatus: record.lifecycle_status,
    evidenceLevel: record.evidence_level,
    conditions: record.conditions ? Object.keys(record.conditions) : [],
    apiGeneration: record.registry_generation ?? null
  };
}

const needCurrent = { id: "validity-current", question: "当前配置是什么？", gap: { type: "parameter" } };
const needHistorical = { id: "validity-historical", question: "历史上这条记录曾经是什么？", gap: { type: "parameter" } };
const config = { select: { knowledgeValidity: { enabled: true, historicalQueryAllowance: true, unknownPolicy: "conditional", allowConditional: true } } };

const superseded = await facts("superseded", 20);
const hypothesis = await facts("hypothesis", 10);
const current = await facts("current", 10);

function assess(records, need) {
  return records.map((record) => {
    const fact = asFact(record);
    const assessment = assessKnowledgeValidity({ fact, need, config, now: Date.now() });
    return { fact: fact.id, local: fact.nativeId, lifecycle: fact.lifecycleStatus, status: assessment.status, reason: assessment.reason, marker: assessment.marker };
  });
}

const result = {
  schemaVersion: 1,
  kind: "knowledge-validity-real-cases",
  generatedAt: new Date().toISOString(),
  baseUrl: BASE,
  source: "isolated Fact API read-only; lifecycle labels from the registry, not authored by Reflex",
  counts: { superseded: superseded.length, hypothesis: hypothesis.length, current: current.length },
  supersededCurrent: assess(superseded, needCurrent),
  supersededHistorical: assess(superseded, needHistorical),
  hypothesisCurrent: assess(hypothesis, needCurrent),
  currentCurrent: assess(current, needCurrent),
  gate: null,
  limitations: [
    "Lifecycle labels come from the existing derived registry; this is not a Memory Ops KSC 1.0 endpoint.",
    "Questions are synthetic and generic; this checks the gate, not Need Detection quality.",
    "No injection is attempted; production Active/Tier2 remain disabled."
  ]
};
const gateCurrent = validityGate({ facts: superseded.map(asFact), need: needCurrent, config });
const gateHistorical = validityGate({ facts: superseded.map(asFact), need: needHistorical, config });
result.gate = {
  currentUsable: gateCurrent.usable.length,
  currentRejected: gateCurrent.rejected.length,
  currentReasons: [...new Set(gateCurrent.rejected.map((r) => r.reason))],
  historicalUsable: gateHistorical.usable.length,
  historicalRejected: gateHistorical.rejected.length,
  historicalReasons: [...new Set(gateHistorical.rejected.map((r) => r.reason))]
};
result.summary = {
  supersededCurrentInvalid: result.supersededCurrent.filter((x) => x.status === "invalid").length,
  supersededHistoricalAllowed: result.supersededHistorical.filter((x) => x.status === "historical").length,
  hypothesisCurrentConditional: result.hypothesisCurrent.filter((x) => x.status === "conditional").length,
  currentCurrentValid: result.currentCurrent.filter((x) => x.status === "valid").length
};

mkdirSync("eval/results", { recursive: true });
const body = JSON.stringify(result, null, 2) + "\n";
writeFileSync(OUT, body);
console.log(JSON.stringify({ out: OUT, bytes: Buffer.byteLength(body), sha256: createHash("sha256").update(body).digest("hex"), counts: result.counts, summary: result.summary, gate: result.gate }, null, 2));
