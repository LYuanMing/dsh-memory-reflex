import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { normalizeConfig } from "../core/config/schema.mjs";
import { createNeed } from "../core/need/model.mjs";
import { assessKnowledgeValidity } from "../core/select/validity.mjs";
import { classifyEvolution } from "../core/select/evolution.mjs";
import { makeFact } from "../test/helpers.mjs";

/**
 * Two controls, kept apart on purpose:
 *   A. controlled fixture - does the gate classify the four backend signals?
 *   B. real KSC snapshot - what would each policy do to the corpus the backend
 *      actually serves? The proposed relations are not accepted Memory Ops
 *      knowledge, so a policy that trusts them deletes real facts.
 */
const root = resolve(import.meta.dirname, "..");
const scope = "viking://user/admin/memories/topics/openviking/";
const config = normalizeConfig({ mode: "active", scope: { project: "openviking" } });
config.scope.scopeUri = scope;
const now = Date.parse("2026-12-02T00:00:00Z");

function kscFact(id, { value = "900", lifecycle = "current", basis = "derived_supported", supersededBy = [], conflict = null, evidenceLevel = "observation" } = {}) {
  return makeFact({
    id, statement: "Ollama 服务端 timeout=" + value + " 秒", evidenceLevel,
    lifecycleStatus: lifecycle,
    ksc: {
      knowledgeKey: "kk:v1:configuration:ollama:timeout",
      lifecycle: { status: lifecycle, basis },
      supersession: { supersededBy, supersedes: [] },
      conflictStatus: conflict,
      evidenceLevel
    }
  });
}

const cases = [];
function addCase(name, { fact, successor, expectedCurrent, expectedHistorical, note }) {
  for (const [purpose, historical, expected] of [["current", false, expectedCurrent], ["historical", true, expectedHistorical]]) {
    const need = createNeed({
      id: "n-" + name + "-" + purpose, kind: "knowledge",
      question: historical ? "历史上 Ollama 的 timeout 曾经是多少？" : "Ollama 的 timeout 是多少？",
      entities: ["Ollama", "timeout"], gap: { type: "parameter", description: "timeout" },
      blocking: true, step: 1, scopeUri: scope, structure: { focus: "timeout", goal: "timeout" }
    });
    const runtimeFacts = successor ? { successorsByKey: new Map([["kk:v1:configuration:ollama:timeout", successor]]) } : {};
    const result = assessKnowledgeValidity({ fact, need, config, now, runtimeFacts });
    cases.push({ name, purpose, status: result.status, reason: result.reason, evolution: result.evolution?.kind ?? null, expected, correct: result.status === expected, note });
  }
}

addCase("committed_supersede_new_value", {
  fact: kscFact("ast-old", { lifecycle: "superseded", basis: "explicit_authoritative", supersededBy: ["ast-new"] }),
  successor: kscFact("ast-new", { value: "300" }),
  expectedCurrent: "invalid", expectedHistorical: "historical",
  note: "A committed correction with a different value: old is not current."
});
addCase("committed_supersede_same_value", {
  fact: kscFact("ast-old", { lifecycle: "superseded", basis: "explicit_authoritative", supersededBy: ["ast-new"] }),
  successor: kscFact("ast-new", { value: "900" }),
  expectedCurrent: "valid", expectedHistorical: "valid",
  note: "REFINE-style restatement: same knowledge, usable."
});
addCase("evidence_upgrade_same_value", {
  fact: kscFact("ast-old", { lifecycle: "superseded", basis: "relation_inferred", supersededBy: ["ast-new"], evidenceLevel: "observation" }),
  successor: kscFact("ast-new", { value: "900", evidenceLevel: "verified" }),
  expectedCurrent: "valid", expectedHistorical: "valid",
  note: "Same value, stronger evidence: an upgrade, not an invalidation."
});
addCase("proposed_supersede", {
  fact: kscFact("ast-old", { lifecycle: "superseded", basis: "confirmed_not_committed", supersededBy: ["ast-new"] }),
  successor: kscFact("ast-new", { value: "300" }),
  expectedCurrent: "conditional", expectedHistorical: "historical",
  note: "Memory Ops has not committed the relation; the old fact stays usable and marked."
});
addCase("committed_supersede_successor_unavailable", {
  fact: kscFact("ast-old", { lifecycle: "superseded", basis: "explicit_authoritative", supersededBy: ["ast-new"] }),
  successor: null,
  expectedCurrent: "invalid", expectedHistorical: "historical",
  note: "Known replaced, replacement not readable: never present the old value."
});
addCase("suspected_conflict", {
  fact: kscFact("ast-old", { lifecycle: "current", basis: "derived_supported", conflict: "suspected" }),
  successor: null,
  expectedCurrent: "conditional", expectedHistorical: "conditional",
  note: "An unconfirmed conflict proposal: keep both, mark the conflict."
});
addCase("no_evolution_signal", {
  fact: kscFact("ast-old", { lifecycle: "current", basis: "derived_supported" }),
  successor: null,
  expectedCurrent: "valid", expectedHistorical: "valid",
  note: "No relation: unchanged behaviour."
});

const controlled = {
  cases: cases.length,
  correct: cases.filter((c) => c.correct).length,
  failures: cases.filter((c) => !c.correct),
  rows: cases
};

// B. real KSC snapshot census
const snapshot = process.env.KSC_SNAPSHOT ?? "D:/OpenVikingData/_work/ksc-snapshot-1";
const assertionsPath = join(snapshot, "assertions.json");
const relationsPath = join(snapshot, "relations.json");
let real = { available: false };
if (existsSync(assertionsPath)) {
  const assertions = JSON.parse(readFileSync(assertionsPath, "utf8"));
  const relations = existsSync(relationsPath) ? JSON.parse(readFileSync(relationsPath, "utf8")) : [];
  const relationsList = Array.isArray(relations) ? relations : relations.relations ?? [];
  const contradicted = new Set();
  const relationStatus = {};
  for (const relation of relationsList) {
    const type = String(relation.relation_type ?? relation.type ?? "").toUpperCase();
    const status = String(relation.status ?? "unknown").toLowerCase();
    relationStatus[type + ":" + status] = (relationStatus[type + ":" + status] ?? 0) + 1;
    if (type === "CONTRADICT") {
      contradicted.add(relation.predecessor_assertion_id);
      contradicted.add(relation.successor_assertion_id);
    }
  }
  const kinds = {};
  const gateStatuses = {};
  let naiveDropped = 0;
  let gateInvalid = 0;
  let naiveOnlyDropped = 0;
  const samples = {};
  const naiveOnlySamples = [];
  const need = createNeed({
    id: "n-census", kind: "knowledge", question: "Ollama 的 timeout 是多少？",
    entities: ["Ollama"], gap: { type: "parameter", description: "timeout" },
    blocking: true, step: 1, scopeUri: scope, structure: { focus: "Ollama", goal: "timeout" }
  });
  for (const assertion of assertions) {
    const lifecycle = String(assertion.lifecycle_status ?? "unknown").toLowerCase();
    const fact = {
      id: assertion.assertion_id,
      statement: assertion.claim?.text ?? assertion.source_facts?.[0]?.original_text ?? "",
      lifecycleStatus: lifecycle,
      ksc: {
        knowledgeKey: assertion.knowledge_key ?? null,
        lifecycle: { status: lifecycle, basis: assertion.lifecycle_basis ?? null },
        supersession: { supersededBy: assertion.superseded_by ?? [], supersedes: assertion.supersedes ?? [] },
        conflictStatus: assertion.conflict_status ?? null
      }
    };
    const evolution = classifyEvolution({ fact, successor: null, historical: false });
    kinds[evolution.kind] = (kinds[evolution.kind] ?? 0) + 1;
    samples[evolution.kind] ??= assertion.assertion_id;
    const gate = assessKnowledgeValidity({ fact: { ...fact, scopeUri: scope, sourceUri: scope + "census.md" }, need, config, now });
    gateStatuses[gate.status] = (gateStatuses[gate.status] ?? 0) + 1;
    if (gate.status === "invalid") gateInvalid++;
    const naive = ["superseded", "retired", "outdated", "historical"].includes(lifecycle)
      || (assertion.superseded_by ?? []).length > 0
      || contradicted.has(assertion.assertion_id)
      || String(assertion.conflict_status ?? "").toLowerCase() === "suspected";
    if (naive) naiveDropped++;
    if (naive && gate.status !== "invalid") {
      naiveOnlyDropped++;
      if (naiveOnlySamples.length < 8) naiveOnlySamples.push({ assertionId: assertion.assertion_id, lifecycle, basis: assertion.lifecycle_basis, conflict: assertion.conflict_status ?? null, gate: gate.status, reason: gate.reason, evolution: evolution.kind });
    }
  }
  real = {
    available: true, snapshot,
    assertions: assertions.length,
    relations: relationsList.length,
    relationStatus,
    evolutionKinds: kinds,
    samples,
    gateStatuses,
    naivePolicyDropped: naiveDropped,
    gateInvalid,
    naiveOnlyDropped,
    naiveOnlySamples,
    contradictedAssertions: contradicted.size
  };
}

const out = {
  schemaVersion: 1,
  kind: "evolution-semantics-evaluation-v1",
  controlled,
  real,
  generatedAt: new Date().toISOString()
};
mkdirSync(join(root, "eval", "results"), { recursive: true });
const name = process.env.EVOLUTION_RESULT ?? "evolution-semantics-20261202.json";
writeFileSync(join(root, "eval", "results", name), JSON.stringify(out, null, 2));
console.log(JSON.stringify({ out: name, controlled: { cases: controlled.cases, correct: controlled.correct, failures: controlled.failures.map((f) => f.name + ":" + f.purpose) }, real: { assertions: real.assertions, kinds: real.evolutionKinds, gate: real.gateStatuses, naivePolicyDropped: real.naivePolicyDropped, gateInvalid: real.gateInvalid, naiveOnlyDropped: real.naiveOnlyDropped } }, null, 2));
