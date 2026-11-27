import { bigramContainment } from "../util/text.mjs";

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
  if (!need.entities?.length) return true;
  const text = (fact.statement + " " + (fact.entities ?? []).join(" ")).toLowerCase();
  return need.entities.some((e) => e && text.includes(String(e).toLowerCase()));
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

/**
 * D-001 hard gate. A fact must cover the need's explicit gap; evidence quality,
 * novelty and blocking never substitute for coverage.
 *
 * coverageMode=inferred keeps the compatibility path based on parser-inferred
 * answersGap. coverageMode=strict additionally requires answerShape(), so a
 * fact that only shares a keyword with the gap family cannot pass.
 */
export function assessGapCoverage({ need, facts, config }) {
  const min = config.select.minGapConfidence;
  const strict = config.select.coverageMode === "strict";
  const covered = [];
  const rejected = [];
  for (const fact of facts) {
    let confidence = 0;
    let method = "none";
    const semantic = fact.semanticCoverageByNeed?.[need.id];
    if (semantic?.covers === true) {
      covered.push({ fact, confidence: Math.max(min, semantic.confidence ?? min), method: "tier2" });
      continue;
    }
    if (semantic?.covers === false) {
      rejected.push({ fact, confidence: 0, method: "tier2", reason: "tier2_rejected" });
      continue;
    }
    const relevance = lexicalRelevance(need, fact);
    if (relevance < config.select.minRelevance) {
      rejected.push({ fact, confidence: 0, method: "low_relevance", reason: "low_relevance", relevance });
      continue;
    }
    const shape = strict ? answerShape(need.gap.type, fact.statement, need.entities) : true;
    if (entityMatch(need, fact) && shape) {
      if ((fact.answersGap ?? []).includes(need.gap.type)) {
        confidence = strict ? 0.85 : 0.9;
        method = strict ? "rule:" + need.gap.type : "declared";
      } else {
        const rel = RELATED[need.gap.type];
        if (rel) {
          for (const t of rel.types) {
            if ((fact.answersGap ?? []).includes(t) && (!strict || answerShape(t, fact.statement, need.entities))) {
              confidence = rel.confidence * (0.6 + 0.4 * Math.min(1, relevance * 3));
              method = "related:" + t;
              break;
            }
          }
        }
      }
    }
    if (confidence >= min) covered.push({ fact, confidence, method });
    else rejected.push({ fact, confidence, method, reason: confidence === 0 ? (strict && !shape ? "coverage_unverified" : "no_gap_coverage") : "below_threshold" });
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
    logger?.("abstain_no_gap_coverage", { need: need.id, gap: need.gap.type, candidates: facts.length, mode: config.select.coverageMode });
    return { ok: false, reason: "gap_not_covered", ...coverage };
  }
  return { ok: true, reason: null, ...coverage };
}
