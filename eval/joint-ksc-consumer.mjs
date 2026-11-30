import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { assertionToFact } from "../core/retrieval/fact-api.mjs";
import { assessKnowledgeValidity } from "../core/select/validity.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const datasetPath = process.env.KSC_DATASET ?? "D:/OpenVikingData/memory_ops/tests/ksc_eval/dataset.json";
const scenarioIds = (process.env.KSC_SCENARIOS ?? "T14,T16,T18,T20,T22,T25,T30,T31,T33").split(",").map((s) => s.trim()).filter(Boolean);
const config = { select: { knowledgeValidity: { enabled: true, historicalQueryAllowance: true, unknownPolicy: "conditional", allowConditional: true, maxRiskLevel: "high" } } };
const SCOPE = "viking://user/admin/memories/topics/";
const dataset = JSON.parse(fs.readFileSync(datasetPath, "utf8"));
const byId = new Map(dataset.scenarios.map((s) => [s.id, s]));

function enrich(assertion, scenario, unit, id) {
  const copy = structuredClone(assertion);
  const gold = unit.gold;
  const source = copy.source_facts?.[0] ?? {};
  source.original_text = source.original_text ?? source.quote ?? copy.claim?.text ?? "";
  copy.source_facts = [source, ...(copy.source_facts ?? []).slice(1)];
  copy.resolution_status = id === gold.current || id === unit.anchor_assertion_id ? gold.resolution_status : (copy.resolution_status ?? "unknown");
  if (id === gold.current || id === unit.anchor_assertion_id) copy.eligibility = { status: gold.eligibility };
  if (gold.successor && id === unit.anchor_assertion_id) copy.successor = gold.successor;
  const risk = (scenario.risks ?? []).find((r) => r.assertion_id === id || (r.affected_assertion_ids ?? []).includes(id));
  if (risk) copy.risk = risk;
  return copy;
}

function conversionFor(scenario, unit, id, scope = SCOPE) {
  const assertion = (scenario.assertions ?? []).find((a) => a.assertion_id === id);
  if (!assertion) return { ok: false, reason: "assertion_not_in_dataset" };
  return assertionToFact(enrich(assertion, scenario, unit, id), { scopeUri: scope, generation: "gen-joint-fixture", relationRevision: 1 });
}

const checks = [];
function check(unitId, name, passed, observed, expected) {
  checks.push({ unit: unitId, check: name, passed: Boolean(passed), observed, expected });
}

for (const scenarioId of scenarioIds) {
  const scenario = byId.get(scenarioId);
  if (!scenario) { check(scenarioId, "scenario_present", false, null, "present"); continue; }
  for (const unit of scenario.units ?? []) {
    const unitId = unit.unit_id;
    const gold = unit.gold;
    if (gold.resolution_status === "not_found") continue;
    const anchorId = unit.anchor_assertion_id;
    const anchor = conversionFor(scenario, unit, anchorId);
    check(unitId, "anchor_converts", anchor.ok, anchor.reason ?? "ok", "ok");
    if (!anchor.ok) continue;
    check(unitId, "resolution_preserved", anchor.fact.ksc.resolutionStatus === gold.resolution_status, anchor.fact.ksc.resolutionStatus, gold.resolution_status);
    check(unitId, "eligibility_preserved", anchor.fact.eligibilityStatus === gold.eligibility, anchor.fact.eligibilityStatus, gold.eligibility);
    if (gold.lifecycle_status) check(unitId, "lifecycle_not_defaulted", anchor.fact.lifecycleStatus !== "current" || gold.lifecycle_status === "current", anchor.fact.lifecycleStatus, "not silently current");

    const question = unit.as_of ? "当时的值是什么？" : "当前值是什么？";
    const anchorValidity = assessKnowledgeValidity({ fact: anchor.fact, need: { question }, config });
    if ((gold.forbidden ?? []).includes(anchorId)) {
      check(unitId, "forbidden_not_valid", anchorValidity.status !== "valid", anchorValidity, "not valid");
    }
    if (gold.current === anchorId) {
      const expected = unit.as_of && gold.lifecycle_status && gold.lifecycle_status !== "current" ? ["valid", "historical"] : ["valid"];
      check(unitId, "current_is_valid", expected.includes(anchorValidity.status), anchorValidity, expected.join("|"));
    }
    if (gold.current && gold.current !== anchorId) {
      const current = conversionFor(scenario, unit, gold.current);
      check(unitId, "successor_converts", current.ok, current.reason ?? "ok", "ok");
      if (current.ok) {
        const currentValidity = assessKnowledgeValidity({ fact: current.fact, need: { question }, config });
        check(unitId, "successor_valid", currentValidity.status === "valid", currentValidity, "valid");
      }
    }
    if (gold.resolution_status === "identity_ambiguous") {
      check(unitId, "ambiguous_not_valid", anchorValidity.status !== "valid", anchorValidity, "not valid");
    }
    if (gold.resolution_status === "relation_incomplete") {
      check(unitId, "incomplete_not_valid", anchorValidity.status !== "valid", anchorValidity, "not valid");
    }
    if (gold.resolution_status === "successor_unavailable_in_scope") {
      check(unitId, "scope_bound_not_valid", anchorValidity.status !== "valid", anchorValidity, "not valid");
    }
  }
}

// T30 unit 3: the team-b successor must be rejected by the scope check, not consumed.
{
  const scenario = byId.get("T30");
  const unit = scenario?.units?.[2];
  if (scenario && unit) {
    const out = conversionFor(scenario, unit, "asrt-78c51a00a7ce10750ae6", "viking://user/admin/memories/topics/team-a/");
    check(unit.unit_id, "out_of_scope_rejected", out.ok === false && out.reason === "scope_mismatch", out.reason ?? "converted", "scope_mismatch");
  }
}

// T31: a request pinned to one generation must not accept another generation.
{
  const scenario = byId.get("T31");
  const unit = scenario?.units?.[0];
  if (scenario && unit) {
    const out = conversionFor(scenario, unit, unit.anchor_assertion_id);
    if (out.ok) {
      const mismatch = assessKnowledgeValidity({ fact: out.fact, need: { question: "当前值是什么？" }, config, runtimeFacts: { knowledgeGeneration: "gen-other" } });
      check(unit.unit_id, "generation_mismatch_rejected", mismatch.status === "invalid" && mismatch.reason === "generation_mismatch", mismatch, "generation_mismatch");
      const same = assessKnowledgeValidity({ fact: out.fact, need: { question: "当前值是什么？" }, config, runtimeFacts: { knowledgeGeneration: "gen-joint-fixture" } });
      check(unit.unit_id, "same_generation_accepted", same.status !== "invalid" || same.reason !== "generation_mismatch", same, "not generation_mismatch");
    }
  }
}

const failed = checks.filter((c) => !c.passed);
const result = {
  schema: "joint-ksc-consumer-v1",
  generatedAt: new Date().toISOString(),
  dataset: datasetPath,
  datasetId: dataset.dataset_id,
  scenarios: scenarioIds,
  scope: SCOPE,
  summary: { checks: checks.length, passed: checks.length - failed.length, failed: failed.length },
  checks,
  failures: failed
};
const outDir = path.join(root, "eval", "results");
fs.mkdirSync(outDir, { recursive: true });
const outPath = process.env.KSC_OUT ?? path.join(outDir, "joint-ksc-consumer-20261130.json");
fs.writeFileSync(outPath, JSON.stringify(result, null, 2) + "\n", "utf8");
console.log(JSON.stringify({ outPath, summary: result.summary, failures: failed.slice(0, 12) }, null, 2));
process.exitCode = failed.length ? 1 : 0;
