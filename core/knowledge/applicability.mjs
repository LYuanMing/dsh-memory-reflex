import { checkApplicability, conditionRevoked } from "../select/applicability.mjs";
import { bigramContainment } from "../util/text.mjs";
import { canonicalSourceUri } from "../facts/identity.mjs";
import { claimVisibility, numericDirectionMismatch } from "./semantics.mjs";

/**
 * P3/P4 applicability asks whether a record applies to the current object,
 * configuration and decision. It is deliberately separate from reliability:
 * an old record can be reliable and still not applicable, and a historical
 * failure can remain useful as a cue even when its condition is not confirmed.
 *
 * Hard gates (scope, explicit revocation, invalid lifecycle, ineligible
 * authority) can never be bypassed by cueing. A false current condition or an
 * object mismatch is different: supplementation stops, but a historical
 * counterexample may still cue the decision.
 */
export const APPLICABILITY_STATES = Object.freeze(["applicable", "conditional", "not_applicable", "unknown", "conflicted"]);

const PLATFORM_WORDS = { win32: /windows|win32|win10|win11/i, linux: /linux|ubuntu|debian/i, darwin: /macos|darwin|osx/i };
const FAILURE_WORDS = /(失败|反例|不行|报错|错误|NO_ROUTE|推翻|否证|counterexample|failure)/i;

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
    || bigramContainment(text, fact.statement) >= 0.5;
  if (!sameObject) return false;
  const visible = claimVisibility({ visibleText: text, claim: fact.statement });
  if (visible.visible) return false;
  const numbers = (fact.statement.match(/-?\d+(?:\.\d+)?/g) ?? []).map(String);
  if (!numbers.length) return false;
  const taskNumbers = new Set((text.match(/-?\d+(?:\.\d+)?/g) ?? []).map((n) => String(Number(n))));
  const factNumbers = new Set(numbers.map((n) => String(Number(n))));
  if (!taskNumbers.size) return false;
  if (![...factNumbers].some((n) => !taskNumbers.has(n))) return false;
  // A different value for the same attribute is the conflict. The numeric
  // mismatch check also catches a nearby number that belongs to another field;
  // require some lexical overlap beyond the shared template.
  return numericDirectionMismatch(text, fact.statement) && bigramContainment(text, fact.statement) >= 0.45;
}

function hardNotApplicable(status, reason, dimensions, reasons) {
  return {
    status, applicable: false, cueEligible: false, hardBlocked: true, dimensions,
    reasons: [...reasons, reason]
  };
}

function authorityOf(fact) {
  const value = fact?.eligibilityStatus ?? fact?.ksc?.eligibilityStatus ?? fact?.ksc?.eligibility?.status ?? "unknown";
  const text = String(value).toLowerCase();
  if (["ineligible", "forbidden", "denied", "blocked"].includes(text)) return "ineligible";
  return text || "unknown";
}

export function assessApplicability({ fact, taskText = "", decisionFrame = null, runtimeFacts = {}, config = null, currentObservation = "" } = {}) {
  const reasons = [];
  const dimensions = {};
  if (!fact) return { status: "unknown", applicable: false, cueEligible: false, hardBlocked: false, dimensions, reasons: ["no_fact"] };
  if (!canonicalSourceUri(fact)) {
    // Source binding is checked by reliability; applicability can still run on
    // an unbound record, but it never becomes a hard authority claim.
    dimensions.source = "unbound";
  }
  const authority = authorityOf(fact);
  dimensions.authority = authority;
  if (authority === "ineligible") return hardNotApplicable("not_applicable", "authority_ineligible", dimensions, reasons);
  const scope = runtimeFacts.allowedScopes ?? (config?.scope?.scopeUri ? [config.scope.scopeUri] : []);
  if (fact.scopeUri && scope.length && !scope.includes(fact.scopeUri)) {
    return hardNotApplicable("not_applicable", "scope_mismatch", { ...dimensions, scope: "mismatch" }, reasons);
  }
  const validity = fact.knowledgeValidity?.status;
  if (validity === "invalid") return hardNotApplicable("not_applicable", "knowledge_invalid", { ...dimensions, lifecycle: fact.knowledgeValidity.reason }, reasons);
  const lifecycle = String(fact.lifecycleStatus ?? fact.ksc?.lifecycle?.status ?? "unknown").toLowerCase();
  if (["superseded", "retired", "invalid", "revoked"].includes(lifecycle)) {
    return hardNotApplicable("not_applicable", "lifecycle_" + lifecycle, { ...dimensions, lifecycle }, reasons);
  }
  dimensions.lifecycle = lifecycle === "unknown" ? "unknown" : lifecycle;
  const task = taskText || decisionFrame?.question || decisionFrame?.objective || "";
  const objectHit = overlap(fact, task);
  dimensions.object = objectHit === true ? "match" : objectHit === false ? "mismatch" : "unknown";
  if (objectHit === false) reasons.push("object_mismatch");

  let conditionRevokedNow = false;
  for (const condition of fact.conditions ?? []) {
    const text = String(condition);
    if (conditionRevoked(text, task)) {
      conditionRevokedNow = true;
      reasons.push("condition_negated");
      break;
    }
    for (const [platform, re] of Object.entries(PLATFORM_WORDS)) {
      if (re.test(text) && runtimeFacts.platform && runtimeFacts.platform !== platform) {
        reasons.push("platform_mismatch");
        dimensions.environment = "mismatch";
      }
    }
    const vm = text.match(/\bv?(\d+)\.(\d+)(?:\.(\d+))?\b/);
    if (vm && runtimeFacts.version && !String(runtimeFacts.version).startsWith(vm[1] + "." + vm[2])) {
      reasons.push("version_mismatch");
      dimensions.version = "mismatch";
    }
  }

  const observation = currentObservation || runtimeFacts.currentObservation || "";
  if (observationConflict(fact, observation)) {
    dimensions.currentObservation = "conflict";
    return { status: "conflicted", applicable: false, cueEligible: true, hardBlocked: false, dimensions, reasons: [...reasons, "current_observation_conflicts"] };
  }
  if (observation && claimVisibility({ visibleText: observation, claim: fact.statement }).visible) dimensions.currentObservation = "consistent";

  const conditions = (fact.conditions ?? []).filter(Boolean);
  const conditionVisibility = conditions.map((c) => claimVisibility({ visibleText: task, claim: String(c), similarityThreshold: 0.55 }));
  const conditionVerified = conditions.length === 0
    ? true
    : conditionVisibility.every((v) => v.visible);
  dimensions.conditions = conditions.length === 0 ? "none" : conditionRevokedNow ? "revoked" : conditionVerified ? "verified_in_task" : "unverified";
  if (!conditionVerified && !conditionRevokedNow) reasons.push("condition_not_confirmed");

  const objectKnown = objectHit === true;
  if (!objectKnown && objectHit !== false) reasons.push("object_not_bound");
  const goal = decisionFrame?.objective ?? decisionFrame?.question ?? "";
  const goalTokens = tokens(goal);
  const factTokens = tokens(fact.statement);
  let goalOverlap = 0;
  for (const t of goalTokens) if (factTokens.has(t)) goalOverlap += 1;
  dimensions.goal = goal && bigramContainment(goal, fact.statement) >= 0.2 ? "aligned" : goal && goalOverlap ? "weakly_aligned" : goal ? "unbound" : "unknown";
  if (dimensions.goal === "unbound") reasons.push("goal_not_bound");

  const historicalFailure = fact.assertionType === "counterexample" || fact.counterexample === true
    || FAILURE_WORDS.test(String(fact.statement ?? ""));
  // A historical failure is a legitimate cue even when its condition is no
  // longer true. Hard gates above still prevent ineligible/revoked records.
  const cueEligible = !conditionRevokedNow && (historicalFailure || dimensions.currentObservation === "conflict");

  if (conditionRevokedNow) {
    return { status: "not_applicable", applicable: false, cueEligible, hardBlocked: false, dimensions, reasons: [...reasons, "condition_revoked"] };
  }
  if (objectHit === false) {
    return { status: "not_applicable", applicable: false, cueEligible, hardBlocked: false, dimensions, reasons };
  }
  if (!conditionVerified && conditions.length) {
    return { status: "conditional", applicable: true, conditional: true, cueEligible: true, hardBlocked: false, dimensions, reasons };
  }
  if (!objectKnown && conditions.length === 0) {
    return { status: "unknown", applicable: false, cueEligible, hardBlocked: false, dimensions, reasons };
  }
  if (dimensions.goal === "unbound") {
    return { status: "unknown", applicable: false, cueEligible, hardBlocked: false, dimensions, reasons };
  }
  return { status: "applicable", applicable: true, cueEligible, hardBlocked: false, dimensions, reasons };
}

export { checkApplicability };
