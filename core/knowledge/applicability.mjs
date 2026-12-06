import { checkApplicability, conditionRevoked } from "../select/applicability.mjs";
import { bigramContainment } from "../util/text.mjs";
import { canonicalSourceUri } from "../facts/identity.mjs";

/**
 * P3 applicability is separate from reliability. It answers "does this record
 * apply to the current object, configuration and decision?" without treating
 * an old or inapplicable record as false. A failure record may remain useful as
 * a cue even when its condition is not currently confirmed.
 */
export const APPLICABILITY_STATES = Object.freeze(["applicable", "conditional", "not_applicable", "unknown", "conflicted"]);

const PLATFORM_WORDS = { win32: /windows|win32|win10|win11/i, linux: /linux|ubuntu|debian/i, darwin: /macos|darwin|osx/i };

function tokens(text) {
  return new Set((String(text ?? "").match(/[A-Za-z][A-Za-z0-9_.-]{1,}|[\u4e00-\u9fa5]{2,}/g) ?? []).map((x) => x.toLowerCase()));
}

function overlap(fact, task) {
  const a = new Set((fact.entities ?? []).map((x) => String(x).toLowerCase()).filter(Boolean));
  const b = tokens(task);
  if (!a.size || !b.size) return null;
  for (const x of a) {
    if (b.has(x)) return true;
    for (const y of b) if (y.length >= 2 && (x.includes(y) || y.includes(x))) return true;
  }
  return false;
}

function observationConflict(fact, observation) {
  if (!observation) return false;
  const text = String(observation);
  // Only compare values when the observation is about the same object. An
  // unrelated tool output that happens to contain other numbers is not a
  // contradiction of this fact.
  const entities = (fact.entities ?? []).map((x) => String(x).toLowerCase()).filter(Boolean);
  const observed = tokens(text);
  const sameObject = entities.some((x) => observed.has(x) || [...observed].some((y) => y.length >= 2 && (x.includes(y) || y.includes(x))))
    || bigramContainment(text, fact.statement) >= 0.25;
  if (!sameObject) return false;
  const numbers = (fact.statement.match(/-?\d+(?:\.\d+)?/g) ?? []).map(String);
  if (!numbers.length) return false;
  const taskNumbers = new Set((text.match(/-?\d+(?:\.\d+)?/g) ?? []).map((n) => String(Number(n))));
  const factNumbers = new Set(numbers.map((n) => String(Number(n))));
  if (!taskNumbers.size) return false;
  return [...factNumbers].some((n) => !taskNumbers.has(n));
}

export function assessApplicability({ fact, taskText = "", decisionFrame = null, runtimeFacts = {}, config = null, currentObservation = "" } = {}) {
  const reasons = [];
  const dimensions = {};
  if (!fact) return { status: "unknown", applicable: false, cueEligible: false, dimensions, reasons: ["no_fact"] };
  const scope = runtimeFacts.allowedScopes ?? (config?.scope?.scopeUri ? [config.scope.scopeUri] : []);
  if (fact.scopeUri && scope.length && !scope.includes(fact.scopeUri)) {
    return { status: "not_applicable", applicable: false, cueEligible: false, dimensions: { scope: "mismatch" }, reasons: ["scope_mismatch"] };
  }
  const validity = fact.knowledgeValidity?.status;
  if (validity === "invalid") return { status: "not_applicable", applicable: false, cueEligible: false, dimensions: { lifecycle: fact.knowledgeValidity.reason }, reasons: ["knowledge_invalid"] };
  const lifecycle = String(fact.lifecycleStatus ?? fact.ksc?.lifecycle?.status ?? "unknown").toLowerCase();
  if (["superseded", "retired", "invalid", "revoked"].includes(lifecycle)) {
    return { status: "not_applicable", applicable: false, cueEligible: false, dimensions: { lifecycle }, reasons: ["lifecycle_" + lifecycle] };
  }
  dimensions.lifecycle = lifecycle === "unknown" ? "unknown" : lifecycle;
  const task = taskText || decisionFrame?.question || decisionFrame?.objective || "";
  const objectHit = overlap(fact, task);
  dimensions.object = objectHit === true ? "match" : objectHit === false ? "mismatch" : "unknown";
  if (objectHit === false) reasons.push("object_mismatch");

  for (const condition of fact.conditions ?? []) {
    const text = String(condition);
    if (conditionRevoked(text, task)) {
      return { status: "not_applicable", applicable: false, cueEligible: false, dimensions: { ...dimensions, conditions: "revoked" }, reasons: [...reasons, "condition_negated"] };
    }
    for (const [platform, re] of Object.entries(PLATFORM_WORDS)) {
      if (re.test(text) && runtimeFacts.platform && runtimeFacts.platform !== platform) {
        return { status: "not_applicable", applicable: false, cueEligible: false, dimensions: { ...dimensions, environment: "mismatch" }, reasons: [...reasons, "platform_mismatch"] };
      }
    }
    const vm = text.match(/\bv?(\d+)\.(\d+)(?:\.(\d+))?\b/);
    if (vm && runtimeFacts.version && !String(runtimeFacts.version).startsWith(vm[1] + "." + vm[2])) {
      return { status: "not_applicable", applicable: false, cueEligible: false, dimensions: { ...dimensions, version: "mismatch" }, reasons: [...reasons, "version_mismatch"] };
    }
  }

  const observation = currentObservation || runtimeFacts.currentObservation || "";
  if (observationConflict(fact, observation)) {
    dimensions.currentObservation = "conflict";
    return { status: "conflicted", applicable: false, cueEligible: true, dimensions, reasons: [...reasons, "current_observation_conflicts"] };
  }
  if (observation && bigramContainment(observation, fact.statement) >= 0.6) dimensions.currentObservation = "consistent";

  const conditions = (fact.conditions ?? []).filter(Boolean);
  const conditionVerified = conditions.length === 0
    ? true
    : conditions.every((c) => bigramContainment(task, String(c)) >= 0.55 || task.includes(String(c)));
  dimensions.conditions = conditions.length === 0 ? "none" : conditionVerified ? "verified_in_task" : "unverified";
  if (!conditionVerified) reasons.push("condition_not_confirmed");
  const objectKnown = objectHit === true;
  if (!objectKnown && objectHit !== false) reasons.push("object_not_bound");
  const goal = decisionFrame?.objective ?? decisionFrame?.question ?? "";
  dimensions.goal = goal && bigramContainment(goal, fact.statement) >= 0.2 ? "aligned" : goal ? "unbound" : "unknown";
  if (dimensions.goal === "unbound") reasons.push("goal_not_bound");

  const historicalFailure = fact.assertionType === "counterexample" || fact.counterexample === true
    || /(失败|反例|不行|错误|NO_ROUTE|未验证|推翻|否证)/.test(fact.statement);
  const cueEligible = historicalFailure && (fact.evidenceLevel !== "unverified" || fact.independentEvidence === true);

  if (objectHit === false) return { status: "not_applicable", applicable: false, cueEligible, dimensions, reasons };
  if (!conditionVerified && conditions.length) {
    return { status: "conditional", applicable: true, conditional: true, cueEligible: true, dimensions, reasons };
  }
  if (!objectKnown && conditions.length === 0) {
    return { status: "unknown", applicable: false, cueEligible, dimensions, reasons };
  }
  if (dimensions.goal === "unbound") {
    return { status: "unknown", applicable: false, cueEligible, dimensions, reasons };
  }
  return { status: "applicable", applicable: true, cueEligible, dimensions, reasons };
}

export { checkApplicability };
