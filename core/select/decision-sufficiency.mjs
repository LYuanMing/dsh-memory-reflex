/**
 * Decision Sufficiency Check (P4).
 *
 * This is not another semantic judge. It asks whether the deterministic P3
 * judgement is supported by the evidence P3 already has: need, coverage,
 * applicability, reliability, visible delta and consequence. A positive
 * judgement with a missing basis becomes semantic_uncertainty; a hard
 * eligibility rejection stays a hard rejection and must never reach Tier-2.
 *
 * The check is intentionally data-driven. It never receives a case id, a gold
 * label or an evaluator-written rationale, so it cannot be tuned to a fixture.
 */

export const SUFFICIENCY_STATUSES = Object.freeze([
  "sufficient",
  "semantic_uncertainty",
  "hard_rejection",
  "risk_deferred"
]);

const POSITIVE_ACTIONS = new Set(["supplement", "cue"]);

function isPositive(action) {
  return POSITIVE_ACTIONS.has(action);
}

function selectedFacts(candidates, judgement) {
  const ids = new Set(judgement?.selectedFactIds ?? []);
  if (!ids.size) return [];
  return (candidates ?? []).filter((fact) => ids.has(fact.id));
}

function hardRejection(reason, basis = {}) {
  return {
    status: "hard_rejection",
    trigger: false,
    l2Eligible: false,
    reasons: [reason],
    dimensions: {
      eligibility: "rejected",
      need: "not_reached",
      coverage: "not_reached",
      applicability: "not_reached",
      epistemic: "not_reached",
      consequence: "not_reached"
    },
    basis
  };
}

/**
 * @param {object} input
 * @param {object} [input.judgement] P3 fields: need, covered, applicability, action, selectedFactIds, risk
 * @param {object} [input.need] admitted Need (structure.focus/requiredAttribute, source, blocking)
 * @param {Array<object>} [input.candidates] candidate facts
 * @param {object} [input.context] taskText, visibleText, platform, version, scopeUri
 * @param {object} [input.gates] observed gate evidence, not inferred from labels
 * @param {object} [input.config] optional thresholds
 */
export function assessDecisionSufficiency({ judgement = {}, need = null, candidates = [], context = {}, gates = {}, config = null } = {}) {
  const action = judgement.action ?? "abstain";
  const selected = selectedFacts(candidates, judgement);
  const basis = {
    needBasis: gates.need ?? null,
    coverageBasis: gates.coverage ?? null,
    applicabilityBasis: gates.applicability ?? null,
    reliability: gates.reliability ?? null,
    delta: gates.delta ?? null,
    consequence: gates.consequence ?? null,
    selectedFactIds: selected.map((fact) => fact.id)
  };

  // 1. Hard eligibility/authority/scope rejection is final. Tier-2 may not
  //    override it; a semantic model cannot make an ineligible fact usable.
  if (gates.hard?.rejected === true) {
    return hardRejection(gates.hard.reason ?? "hard_rejection", basis);
  }
  if (!candidates.length && action !== "abstain") {
    return hardRejection("no_candidates", basis);
  }

  const reasons = [];
  const dimensions = {
    eligibility: "passed",
    need: "sufficient",
    coverage: "sufficient",
    applicability: "sufficient",
    epistemic: "sufficient",
    consequence: "normal"
  };

  // 2. Need basis. A need is established only by an observed decision/gap
  //    (decision binding, explicit gap, failure/recovery, or a blocking need).
  //    A question mark alone is not a decision basis.
  const needBasis = gates.need;
  if (needBasis) {
    if (judgement.need === "no" && isPositive(action)) {
      reasons.push("positive_action_without_need");
      dimensions.need = "contradicted";
    }
  }

  // 3. Coverage basis. covered=yes must be backed by a visible statement and
  //    by any conditions/exceptions that the fact actually carries. A high
  //    lexical overlap is not coverage when the qualifier is absent.
  const coverage = gates.coverage;
  if (coverage) {
    if (judgement.covered === "yes") {
      if (coverage.statementVisible === false) {
        reasons.push("coverage_without_visible_statement");
        dimensions.coverage = "unsubstantiated";
      }
      if (coverage.conditionsVisible === false || coverage.exceptionsVisible === false) {
        reasons.push("coverage_without_qualifiers");
        dimensions.coverage = "unsubstantiated";
      }
    }
  }

  // 4. Applicability basis. applicable must bind the same object and confirm
  //    every selected fact condition; not_applicable must cite a revocation.
  const applicability = gates.applicability;
  if (applicability) {
    if (judgement.applicability === "applicable") {
      if ((applicability.conditionsUnverified ?? 0) > 0) {
        reasons.push("applicability_without_condition_basis");
        dimensions.applicability = "unsubstantiated";
      }
      if (applicability.objectMatch === false) {
        reasons.push("object_mismatch");
        dimensions.applicability = "contradicted";
      }
      if (applicability.unitMismatch === true) {
        reasons.push("unit_mismatch");
        dimensions.applicability = "contradicted";
      }
    } else if (judgement.applicability === "not_applicable" && applicability.hasConditions === true && applicability.revoked !== true) {
      reasons.push("not_applicable_without_revocation");
      dimensions.applicability = "unsubstantiated";
    }
  }

  // 5. Epistemic basis. A weak or conflicting record cannot be presented as a
  //    settled fact. This is a provenance/status check, not a truth claim.
  if (action === "supplement" && gates.reliability && ["low", "unknown"].includes(gates.reliability.level)) {
    reasons.push("reliability_below_supplement_threshold");
    dimensions.epistemic = "insufficient";
  }
  if (gates.shapeMismatch === true) {
    reasons.push("decision_shape_mismatch");
    dimensions.need = "unsubstantiated";
  }
  if (gates.epistemic?.statusConflict === true) {
    reasons.push("epistemic_status_conflict");
    dimensions.epistemic = "contradicted";
  }
  if (gates.delta?.fullyKnown === true && isPositive(action)) {
    reasons.push("known_fact_reselected");
    dimensions.epistemic = "redundant";
  }

  // 6. Consequence. A high-risk positive action is deferred unless the
  //    caller supplied explicit authorization or a complete hard basis.
  if (judgement.risk === "high" && isPositive(action)) {
    dimensions.consequence = "high";
    if (gates.consequence?.authorized !== true || reasons.length) {
      return {
        status: "risk_deferred",
        trigger: true,
        l2Eligible: true,
        reasons: [...new Set([...reasons, "high_risk_positive_action"])],
        dimensions,
        basis
      };
    }
  }

  if (reasons.length) {
    return {
      status: "semantic_uncertainty",
      trigger: true,
      l2Eligible: true,
      reasons: [...new Set(reasons)],
      dimensions,
      basis
    };
  }

  return {
    status: "sufficient",
    trigger: false,
    l2Eligible: false,
    reasons: [],
    dimensions,
    basis
  };
}

/**
 * Build the gate evidence for one admitted Need from facts and the visible
 * context. This is the shared adapter used by the zero-call replay; the runtime
 * can populate the same fields from validity/necessity/applicability/trust.
 */
export function observeGates({ need, candidates = [], context = {}, config = null } = {}) {
  const text = String(context.visibleText ?? context.taskText ?? "");
  const selected = candidates;
  const conditions = selected.flatMap((fact) => fact.conditions ?? []);
  const exceptions = selected.flatMap((fact) => fact.exceptions ?? []);
  const identityAlias = selected.some((fact) => Boolean(fact.identityAlias));
  const statementVisible = identityAlias || selected.some((fact) => visibleClaim(text, fact.statement));
  const conditionsVisible = conditions.length === 0 || conditions.every((c) => visibleClaim(text, c));
  const exceptionsVisible = exceptions.length === 0 || exceptions.every((e) => visibleClaim(text, e));
  const focus = need?.structure?.focus ?? null;
  const required = need?.structure?.requiredAttribute ?? null;
  const objectCheckable = isTechnicalIdentifier(focus);
  const objectMatch = !objectCheckable || selected.every((fact) => containsEntity(fact.statement, focus));
  const unitMismatch = selected.some((fact) => unitsConflict(text, fact.statement));
  const statusConflict = selected.some((fact) => statusConflictIn(text, fact.statement));
  const shapeMismatch = Boolean(need?.question && asksForProperty(need.question)
    && selected.length > 0 && selected.every((fact) => isDefinitional(fact.statement)));
  return {
    need: {
      decisionBound: Boolean(need?.structure?.decisionId || need?.decision?.id),
      explicitGap: Boolean(need?.gap?.type && need?.structure?.requiredAttribute),
      failure: need?.source?.type === "tool-result" && /fail|error|失败|报错/i.test(String(need?.question ?? ""))
    },
    coverage: { statementVisible, conditionsVisible, exceptionsVisible, anyCandidateCovers: statementVisible },
    applicability: {
      conditionsUnverified: conditions.filter((c) => !visibleClaim(text, c)).length,
      objectMatch,
      unitMismatch,
      hasConditions: conditions.length > 0,
      revoked: conditions.some((c) => conditionRevoked(c, text))
    },
    epistemic: { statusConflict },
    shapeMismatch
  };
}

function visibleClaim(text, claim) {
  const body = String(text ?? "");
  const c = String(claim ?? "");
  if (!body || !c) return false;
  const normalized = c.replace(/^(仅当|当|若|如果)/, "").replace(/(时|的情况下|条件下)$/, "").trim();
  const tokens = normalized.match(/[A-Za-z][A-Za-z0-9_.-]{2,}|\d+(?:\.\d+)?|[\u4e00-\u9fff]{2,}/g) ?? [];
  if (!tokens.length) return false;
  const clauses = body.split(/[。；;\n]/).filter(Boolean);
  for (const clause of clauses) {
    const hit = tokens.filter((t) => clause.includes(t)).length;
    if (hit / tokens.length < 0.75) continue;
    const first = clause.indexOf(tokens[0]);
    const before = first > 0 ? clause.slice(Math.max(0, first - 12), first) : "";
    if (/(?:没有|未|不|尚未|正在)\s*$/.test(before)) continue;
    // A condition merely posed inside a question is not confirmed. The clause
    // may still assert it before the question mark (e.g. "已启用，值是多少？").
    if (/[?？]|是否|多少|吗/.test(clause) && !/(?:已|当前|确认|成立)/.test(clause)) continue;
    return true;
  }
  return false;
}

function containsEntity(text, entity) {
  const e = String(entity ?? "").trim();
  if (!e) return true;
  const body = String(text ?? "").toLowerCase();
  if (body.includes(e.toLowerCase())) return true;
  const base = e.replace(/\.[A-Za-z0-9]{1,5}$/, "");
  if (base !== e && body.includes(base.toLowerCase())) return true;
  const tokens = e.match(/[A-Za-z][A-Za-z0-9_.-]{2,}/g) ?? [];
  return tokens.length > 1 && tokens.every((t) => body.includes(t.toLowerCase()));
}

function isTechnicalIdentifier(value) {
  const v = String(value ?? "").trim();
  return /^[A-Za-z][A-Za-z0-9_.-]{2,}$/.test(v) && !/^(the|and|for|from|this|that|topic|delta|need|fact|value|timeout|version|parameter)$/i.test(v);
}

function asksForProperty(question) {
  return /(是否|能否|可达|成立|生效|已|未|正在|多少|几|哪|如何|为什么)/.test(String(question ?? ""));
}

function isDefinitional(statement) {
  return /(表示|指的是|定义为|含义是|即为|就是指)/.test(String(statement ?? ""));
}

function unitsConflict(text, statement) {
  const units = (s) => [...String(s ?? "").matchAll(/(\d+(?:\.\d+)?)\s*(毫秒|秒|分钟|小时|ms|s|min|h)(?![A-Za-z])/gi)].map((m) => ({
    n: Number(m[1]),
    u: m[2].toLowerCase().replace("毫秒", "ms").replace("秒", "s").replace("分钟", "min").replace("小时", "h")
  }));
  const a = units(text), b = units(statement);
  if (!a.length || !b.length) return false;
  return a.some((x) => b.some((y) => x.n === y.n && x.u !== y.u));
}

function statusConflictIn(text, statement) {
  const claim = String(statement ?? "");
  const body = String(text ?? "");
  const pairs = [
    ["已验证", /(?:未|尚未|正在|待)验证/],
    ["已经验证", /(?:未|尚未|正在|待)验证/],
    ["未验证", /已验证/],
    ["已确认", /(?:未|尚未|待)确认/]
  ];
  return pairs.some(([a, b]) => claim.includes(a) && b.test(body));
}

function conditionRevoked(condition, text) {
  const body = String(text ?? "");
  const subject = String(condition ?? "").replace(/^(仅当|当|若|如果)/, "").replace(/(时|的情况下|条件下)$/, "").trim();
  if (!subject) return false;
  const tokens = subject.match(/[A-Za-z][A-Za-z0-9_.-]{1,}|\d+\.\d+/g) ?? [];
  return tokens.some((t) => {
    const escaped = t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp("(?:没有|没|未|不|不再|关闭|禁用|停用|关掉)\\s*(?:启用|使用|开启|打开|考虑|涉及)?\\s*" + escaped, "i").test(body);
  });
}
