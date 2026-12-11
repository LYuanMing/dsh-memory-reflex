import { bigramContainment } from "../util/text.mjs";
import { assessGrounding, attributeTokens, containsEntity, isLimitationQuestion, primaryEntity, scopeCompatible } from "./grounding.mjs";
import { assertionUsable } from "../facts/assertion.mjs";

const RELATED = {
  condition: { types: ["parameter", "condition", "version"], confidence: 0.65 },
  version: { types: ["version", "parameter", "condition"], confidence: 0.7 },
  parameter: { types: ["parameter", "version", "condition"], confidence: 0.7 },
  step: { types: ["procedure", "step"], confidence: 0.7 },
  failure_cause: { types: ["counterexample", "failure_cause", "step"], confidence: 0.65 },
  counterexample: { types: ["counterexample", "failure_cause"], confidence: 0.65 },
  definition: { types: ["definition", "parameter"], confidence: 0.55 }
};

const SHAPE = {
  version: /(版本\s*[是为：:]?\s*[vV]?\d|\bv\d+\.\d+|\b\d+\.\d+\.\d+)/i,
  parameter: /(上限|下限|默认|最大|最小|阈值|限制|取值|范围|不超过|至少|最多|仅|参数|\d)/,
  procedure: /(步骤|流程|先.*(然后|再)|第[一二三1-3]步|执行以下|运行以下|^\s*\d+\.)/m,
  condition: /(如果|当|仅当|条件|前提|适用于|只有.*才)/,
  counterexample: /(反例|失败|未验证|未证实|不支持|相反|例外|推翻|否证)/,
  failure_cause: /(原因|因为|导致|由于|根因)/,
  definition: /(是指|指的是|定义为|称为|含义|即|就是)/
};

function lexicalRelevance(need, fact) {
  return bigramContainment(need.question ?? "", fact.statement ?? "");
}

function entityMatch(need, fact) {
  // The need may carry a context label ("配置回读") in entities while its
  // structure.focus is the actual requested attribute ("timeout"). The fact
  // only needs to bind one of them; otherwise a newer value that omits the
  // conversational label is rejected even though grounding found the attribute.
  const required = [...(need.entities ?? []), primaryEntity(need)].filter(Boolean);
  if (!required.length) return true;
  const text = fact.statement + " " + (fact.entities ?? []).join(" ");
  // Use the same entity matcher as grounding: a launcher filename in the
  // question ("device-cli.cmd") matches the executable in the fact
  // ("device-cli"). A raw substring test rejected that otherwise-grounded fact.
  return required.some((e) => containsEntity(text, e));
}

/**
 * Rule-based answer-shape check: the fact must answer the question's own gap,
 * not merely mention a keyword from the gap family. Clauses keep the version /
 * limit / step token tied to an entity instead of matching anywhere in the text.
 */
export function answerShape(type, statement, entities = []) {
  const shapeType = type === "step" ? "procedure" : type;
  const re = SHAPE[shapeType];
  if (!re) return false;
  for (const clause of String(statement ?? "").split(/[；;。\n]/)) {
    if (!clause.trim()) continue;
    const lower = clause.toLowerCase();
    if (entities.length && !entities.some((e) => e && lower.includes(String(e).toLowerCase()))) continue;
    if (re.test(clause)) return true;
  }
  return false;
}

function semanticHardGate(need, fact, semantic = null) {
  const entity = primaryEntity(need);
  if (!entity) return { ok: false, reason: "no_focus_entity" };
  // Scope and assertion are authority/identity gates: L2 may never bypass them.
  if (!scopeCompatible(need, fact)) return { ok: false, reason: "scope_mismatch" };
  if (!assertionUsable(fact.assertionType ?? "assertion", need)) return { ok: false, reason: "non_assertion_fact" };
  // A lexical entity mismatch can be a wording problem, not an identity
  // mismatch. Joint L2 may override this soft gate only when it explicitly
  // selected the fact and recorded evidence; the audit keeps the override.
  if (!containsEntity(fact.statement ?? "", entity) && semantic?.allowEntityOverride !== true) {
    return { ok: false, reason: "entity_mismatch" };
  }
  return { ok: true };
}

/**
 * D-001 hard gate. A fact must cover the need's explicit gap; evidence quality,
 * novelty and blocking never substitute for coverage.
 *
 * Grounding is always on by default: the focus entity must occur in the fact,
 * the fact must stay in scope, and the fact must carry the requested attribute
 * or gap in the same clause. Tier-2 may override the attribute/gap rule, but
 * never the entity or scope hard gate.
 */
export function assessGapCoverage({ need, facts, config }) {
  const min = config.select.minGapConfidence;
  const strict = config.select.coverageMode === "strict";
  const groundingOn = config.select.grounding !== false;
  const covered = [];
  const rejected = [];
  for (const fact of facts) {
    let confidence = 0;
    let method = "none";
    const semantic = fact.semanticCoverageByNeed?.[need.id];
    if (semantic?.covers === true) {
      const hard = semanticHardGate(need, fact, semantic);
      if (!hard.ok) {
        rejected.push({ fact, confidence: 0, method: "tier2", reason: "tier2_" + hard.reason });
        continue;
      }
      covered.push({ fact, confidence: Math.max(min, semantic.confidence ?? min), method: "tier2" });
      continue;
    }
    if (semantic?.covers === false) {
      rejected.push({ fact, confidence: 0, method: "tier2", reason: "tier2_rejected" });
      continue;
    }
    const relevance = lexicalRelevance(need, fact);
    // D-035: a tool-result need's "question" is machine output (stderr, exit text),
    // so word overlap with a knowledge statement is not a meaningful relevance
    // signal. Grounding (focus entity + gap in the same clause) stays the hard
    // gate; a user-question need keeps the lexical floor.
    const machineQuestion = need.source?.type === "tool-result";
    // A P3 potential need is synthesized from an activated fact and its own
    // condition/dependency wording; its "question" is not a user utterance.
    // P3 adjudication already bound it to the current decision, so the lexical
    // floor would reject the exact fact that raised the gap by construction.
    // Grounding, scope, assertion and delta gates still apply.
    const syntheticQuestion = machineQuestion || need.source?.type === "potential-need";
    // A "use the default timeout" instruction names an action, not a fact's
    // wording; its lexical overlap with "timeout must be 300" is legitimately
    // low. The default-parameter need keeps the grounding hard gate but skips
    // the lexical floor, which was built for natural-language questions.
    const defaultParameterNeed = need.structure?.defaultParameter === true;
    // An explicit task-level knowledge gap names the subject and says the value
    // is not in the prompt; its wording cannot be expected to overlap the
    // answer. Grounding (focus/attribute/scope/assertion) remains the hard gate.
    const explicitTaskGap = need.source?.explicitKnowledgeGap === true;
    // A compound sub-proposition is synthesized from the task decision object;
    // its wording is not the user's utterance. Grounding and the attribute/gap
    // checks stay hard; the lexical floor would reject the very fact that binds
    // the subject.
    const compoundSub = Boolean(need.structure?.compoundOf);
    if (!syntheticQuestion && !defaultParameterNeed && !explicitTaskGap && !compoundSub && relevance < config.select.minRelevance) {
      rejected.push({ fact, confidence: 0, method: "low_relevance", reason: "low_relevance", relevance });
      continue;
    }

    const exact = (fact.answersGap ?? []).includes(need.gap.type);
    // A named attribute cannot be answered by a different gap family. For
    // example "commitTokenThreshold 应设为多少" must not accept a version fact
    // just because the fact carries both the entity and a version literal.
    const explicitAttribute = attributeTokens(need)
      .filter((token) => !/^(取值或限制|取值|限制|参数|多少|版本|操作步骤|步骤|流程)$/.test(token))
      .length > 0;
    let grounding = { ok: true, method: "ungrounded" };
    if (groundingOn) {
      grounding = assessGrounding({ need, fact });
      if (!grounding.ok) {
        // The exact/related label is not a bypass: grounding stays a hard gate.
        // A known-limitations question must not fall back to a version or
        // parameter fact: that is the CASE-C failure mode.
        for (const t of (isLimitationQuestion(need) ? [] : RELATED[need.gap.type]?.types ?? [])) {
          if (explicitAttribute && t !== need.gap.type) continue;
          if (!(fact.answersGap ?? []).includes(t)) continue;
          const related = assessGrounding({ need: { ...need, gap: { ...need.gap, type: t } }, fact });
          if (related.ok) {
            grounding = { ...related, relatedType: t };
            break;
          }
        }
      }
      if (!grounding.ok) {
        rejected.push({ fact, confidence: 0, method: "grounding", reason: grounding.reason, grounding, relevance });
        continue;
      }
    }

    const shape = strict && !compoundSub ? answerShape(need.gap.type, fact.statement, need.entities) : true;
    if (entityMatch(need, fact) && shape) {
      if (exact) {
        if (grounding.method === "premise_correction") {
          confidence = Math.max(min, 0.75);
          method = "premise_correction";
        } else {
          confidence = strict ? 0.85 : 0.9;
          method = strict ? "rule:" + need.gap.type : "declared";
        }
      } else if (groundingOn && grounding.ok) {
        // The grounding rule itself establishes that the fact carries the
        // requested attribute/gap. answersGap is an optional parser annotation,
        // not a second hard gate; otherwise most anchored facts are dropped.
        confidence = grounding.method === "premise_correction" ? Math.max(min, 0.75) : 0.8;
        method = grounding.method === "premise_correction" ? "premise_correction" : "grounded:" + need.gap.type;
      } else {
        const rel = RELATED[need.gap.type];
        if (rel) {
          for (const t of rel.types) {
            if (!(fact.answersGap ?? []).includes(t)) continue;
            if (strict && !answerShape(t, fact.statement, need.entities)) continue;
            if (groundingOn) {
              const relatedGrounding = assessGrounding({ need: { ...need, gap: { ...need.gap, type: t } }, fact });
              if (!relatedGrounding.ok) continue;
            }
            confidence = rel.confidence * (0.6 + 0.4 * Math.min(1, relevance * 3));
            method = "related:" + t;
            break;
          }
        }
      }
    }
    if (confidence >= min) covered.push({ fact, confidence, method });
    else rejected.push({
      fact,
      confidence,
      method,
      reason: confidence === 0 ? (groundingOn ? "no_gap_coverage" : "coverage_unverified") : "below_threshold"
    });
  }
  return {
    ok: covered.length > 0,
    covered,
    rejected,
    maxConfidence: covered.reduce((m, c) => Math.max(m, c.confidence), 0)
  };
}

export function necessityGate({ need, facts, config, logger = null }) {
  const coverage = assessGapCoverage({ need, facts, config });
  if (!coverage.ok) {
    logger?.("abstain_no_gap_coverage", {
      need: need.id,
      gap: need.gap.type,
      candidates: facts.length,
      candidateIds: facts.map((fact) => fact.id),
      mode: config.select.coverageMode
    });
    return { ok: false, reason: "gap_not_covered", ...coverage };
  }
  return { ok: true, reason: null, ...coverage };
}