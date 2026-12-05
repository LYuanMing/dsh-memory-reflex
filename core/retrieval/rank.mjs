import { candidateFactKey } from "../facts/identity.mjs";
import { bigramContainment, detectNegation, normalizeSpace } from "../util/text.mjs";
import { evidenceScore } from "../select/conflict.mjs";
import { assessGrounding, containsEntity, scopeCompatible } from "../select/grounding.mjs";
import { assessBinding } from "../select/binding.mjs";

const RELATED_GAPS = {
  condition: ["parameter", "condition", "version"],
  version: ["version", "parameter", "condition"],
  parameter: ["parameter", "version", "condition"],
  step: ["procedure", "step"],
  failure_cause: ["counterexample", "failure_cause", "step"],
  counterexample: ["counterexample", "failure_cause"],
  definition: ["definition", "parameter"]
};

function versions(text) {
  return [...String(text ?? "").matchAll(/(?:v|version\s*)?(\d+\.\d+(?:\.\d+)?)/gi)].map((m) => m[1]);
}

function gapTerms(type) {
  return ({ parameter: ["上限", "下限", "默认", "阈值", "取值", "配置", "参数"],
    condition: ["条件", "前提", "仅当", "适用", "限制"],
    version: ["版本", "version", "兼容", "固件"],
    step: ["步骤", "流程", "命令", "操作"],
    counterexample: ["反例", "失败", "未验证", "例外", "推翻"],
    failure_cause: ["原因", "根因", "报错", "导致"],
    definition: ["是指", "定义", "含义", "是什么"] })[type] ?? [];
}

/**
 * Deterministic fact-level ranking. It intentionally uses only shallow
 * features (identifier/entity, attribute, gap terms, lexical overlap, decision
 * overlap, evidence and version agreement); no model call and no schema change.
 * It runs before maxCandidates truncation and can be swapped for BM25/embeddings
 * behind the same interface.
 */
export function rankFact({ fact, need, decisionFrame = null, config = null }) {
  const statement = normalizeSpace(fact?.statement ?? "");
  const focus = need?.structure?.focus ?? need?.entities?.[0] ?? null;
  const attribute = need?.structure?.requiredAttribute ?? need?.gap?.type ?? "";
  const entityHit = focus ? containsEntity(statement, focus) : false;
  const attrTerms = [attribute, ...gapTerms(need?.gap?.type)].filter(Boolean);
  const attributeHit = attrTerms.some((t) => statement.toLowerCase().includes(String(t).toLowerCase()));
  const gapHit = (fact?.answersGap ?? []).includes(need?.gap?.type);
  const lexical = bigramContainment(need?.question ?? "", statement);
  const decision = decisionFrame?.pendingDecision ? bigramContainment(decisionFrame.pendingDecision, statement) : 0;
  const evidence = evidenceScore(fact?.evidenceLevel);
  const needVersions = versions([need?.question, focus].filter(Boolean).join(" "));
  const factVersions = versions(statement);
  let version = 0;
  if (needVersions.length && factVersions.length) {
    version = factVersions.some((v) => needVersions.includes(v)) ? 1 : -1;
  }
  const negated = detectNegation(statement);
  const condition = (need?.structure?.conditions ?? []).some((c) => {
    const token = String(c).replace(/^(必须|不能|不要|禁止|只能|仅|不得|务必)\s*/, "").trim();
    return token.length >= 2 && statement.includes(token);
  });
  const scope = scopeCompatible(need, fact) ? 1 : 0;
  const binding = assessBinding({ need, fact });
  const relatedGap = RELATED_GAPS[need?.gap?.type]?.some((t) => (fact?.answersGap ?? []).includes(t)) ?? false;
  // Rank by the same hard gate the selector uses. Without this, a fact that
  // actually grounds the need can sit below lexical neighbours and be dropped
  // by the 64-candidate cap before the gate ever sees it.
  let grounded = assessGrounding({ need, fact }).ok;
  if (!grounded) {
    for (const t of RELATED_GAPS[need?.gap?.type] ?? []) {
      if (assessGrounding({ need: { ...need, gap: { ...need.gap, type: t } }, fact }).ok) { grounded = true; break; }
    }
  }
  const score =
    (scope ? 0 : -10) +
    0.35 * (entityHit ? 1 : 0) +
    0.18 * (attributeHit ? 1 : 0) +
    0.12 * (gapHit ? 1 : 0) +
    0.06 * (relatedGap ? 1 : 0) +
    0.12 * (grounded ? 1 : 0) +
    0.15 * lexical +
    0.10 * decision +
    0.05 * evidence +
    0.10 * binding.score +
    0.05 * (version > 0 ? 1 : 0) +
    (condition ? 0.05 : 0) +
    (version < 0 ? -0.20 : 0) +
    (negated && need?.gap?.type !== "counterexample" ? -0.03 : 0);
  return {
    fact, score: Number(score.toFixed(6)),
    components: {
      entity: entityHit ? 1 : 0, attribute: attributeHit ? 1 : 0, gap: gapHit ? 1 : 0, relatedGap: relatedGap ? 1 : 0, grounded: grounded ? 1 : 0,
      lexical: Number(lexical.toFixed(3)), decision: Number(decision.toFixed(3)),
      evidence, version, condition: condition ? 1 : 0, negated, binding: binding.score, atomicity: binding.atomicity, qualifier: binding.qualifier
    }
  };
}

export function rankFacts({ facts = [], need, decisionFrame = null, config = null }) {
  return facts
    .filter((f) => f && (scopeCompatible(need, f)))
    .map((fact) => rankFact({ fact, need, decisionFrame, config }))
    .sort((a, b) => b.score - a.score || a.fact.statement.length - b.fact.statement.length);
}

export function mergeRanked(target, facts, {
  max = 64, need, decisionFrame = null, config = null, extraOrigin = "fact-api", extraQuota = null
} = {}) {
  const seen = new Set();
  const pool = [];
  for (const f of [...(target ?? []), ...(facts ?? [])]) {
    if (!f?.id || seen.has(candidateFactKey(f))) continue;
    seen.add(candidateFactKey(f));
    pool.push(f);
  }
  if (config?.retrieval?.factRanking === false) return pool.slice(0, max);
  const extras = pool.filter((f) => f.origin === extraOrigin);
  const primary = pool.filter((f) => f.origin !== extraOrigin);
  const ranked = rankFacts({ facts: pool, need, decisionFrame, config });
  // An optional source must not crowd the base path out of the candidate cap.
  // Keep a quota for primary facts before admitting optional-origin ones.
  if (!extras.length || !primary.length || !extraOrigin) return ranked.slice(0, max).map((r) => r.fact);
  const quota = Math.max(1, Math.floor(max / 4));
  const extraSlots = Math.min(extras.length, Math.max(0, Math.min(quota, extraQuota ?? quota)));
  const primarySlots = Math.max(0, max - extraSlots);
  const primaryRanked = primary.length > max
    ? rankFacts({ facts: primary, need, decisionFrame, config })
    : ranked.filter((r) => r.fact.origin !== extraOrigin);
  const extraRanked = ranked.filter((r) => r.fact.origin === extraOrigin);
  const picked = [...primaryRanked.slice(0, primarySlots)];
  const pickedIds = new Set(picked.map((r) => candidateFactKey(r.fact)));
  for (const row of extraRanked) {
    if (picked.length >= max) break;
    if (pickedIds.has(candidateFactKey(row.fact))) continue;
    picked.push(row);
    pickedIds.add(candidateFactKey(row.fact));
  }
  for (const row of primaryRanked) {
    if (picked.length >= max) break;
    if (pickedIds.has(candidateFactKey(row.fact))) continue;
    picked.push(row);
    pickedIds.add(candidateFactKey(row.fact));
  }
  return picked.slice(0, max).map((r) => r.fact);
}

/** Per-topic ranked cap: maxFactsPerTopic is now enforced after ranking, not by slice(0,N). */
export function factsFromDocuments(documents, { need, decisionFrame = null, config = null } = {}) {
  const out = [];
  const perTopic = config?.retrieval?.maxFactsPerTopic ?? 60;
  for (const doc of documents ?? []) {
    const facts = doc?.parsed?.facts ?? [];
    if (config?.retrieval?.factRanking === false) {
      for (const fact of facts.slice(0, perTopic)) out.push(fact);
      continue;
    }
    const ranked = rankFacts({ facts, need, decisionFrame, config });
    for (const r of ranked.slice(0, perTopic)) out.push(r.fact);
  }
  return out;
}
