import { candidateFactKey } from "../facts/identity.mjs";
import { bigramContainment, normalizeSpace } from "../util/text.mjs";
import { sha1 } from "../util/hash.mjs";

/**
 * P2 behavior intent is a diagnostic derived only from public behavior:
 * tool name, tool arguments, task text and tool result. It is not private CoT,
 * not a Need and not an injection trigger. Ordinary read/write/edit calls stay
 * "none" unless the task and observation establish a concrete decision context.
 */
export function inferBehaviorIntent({ state, tool = null, text = "", isError = false, repeated = false, successNovelty = false } = {}) {
  const name = String(tool ?? "").toLowerCase();
  const body = normalizeSpace((text ?? "") + " " + (state?.taskFrame?.question ?? state?.taskSummary ?? "")).slice(0, 1200);
  if (isError) return { action: "recovering", confidence: 0.8, basis: "tool_error" };
  if (repeated) return { action: "repeating", confidence: 0.75, basis: "repeated_call" };
  if (/(run|test|build|deploy|implement|apply|patch|修改|实现|部署|编译|烧录)/i.test(name) || /(实现|修改|部署|运行验证|烧录)/.test(body)) {
    return { action: "implementing", confidence: 0.55, basis: "tool_and_task" };
  }
  if (/(write|edit|apply_patch|create|delete|rename)/i.test(name)) {
    return { action: "modifying", confidence: 0.5, basis: "write_tool" };
  }
  if (/(grep|glob|search|find|read|web_fetch|web_search)/i.test(name) || successNovelty) {
    return { action: "searching", confidence: successNovelty ? 0.6 : 0.4, basis: "observation" };
  }
  if (/(verify|check|validate|test)/i.test(name)) {
    return { action: "verifying", confidence: 0.5, basis: "verification_tool" };
  }
  return { action: "none", confidence: 0, basis: null };
}

function factOf(item) {
  return item?.fact ?? item;
}

function openNeedCovers(fact, openNeeds) {
  const statement = String(fact?.statement ?? "");
  for (const need of openNeeds ?? []) {
    if (!need?.question) continue;
    if (bigramContainment(need.question, statement) >= 0.55) return true;
  }
  return false;
}

function visibleIn(text, detail) {
  const hay = normalizeSpace(text);
  const needle = normalizeSpace(detail);
  if (!needle) return true;
  return hay.includes(needle) || bigramContainment(hay, needle) >= 0.55;
}

function conditionGap(fact, contextText, taskText) {
  const conditions = (fact?.conditions ?? []).map((c) => normalizeSpace(String(c))).filter(Boolean);
  if (!conditions.length) return null;
  const hay = contextText + " " + taskText;
  for (const condition of conditions) {
    // The whole condition must be effectively present. A single shared keyword
    // such as "ACK" is not confirmation that "ACK 门控已确认" holds.
    if (!visibleIn(hay, condition)) return condition;
  }
  return null;
}

function reasonFor({ fact, contextKnowledge, contextText, taskText, intent }) {
  const condition = conditionGap(fact, contextText, taskText);
  if (condition) return { type: "condition_gap", detail: condition, impact: "缺失条件可能改变当前决定" };
  const exception = (fact?.exceptions ?? []).map(String).find((e) => !visibleIn(contextText + " " + taskText, e));
  if (exception) {
    return { type: "exception_gap", detail: exception, impact: "历史例外可能否定当前计划" };
  }
  const dependency = (fact?.dependsOn ?? []).map((d) => String(d?.id ?? d)).find((d) => !visibleIn(contextText + " " + taskText, d));
  if (dependency) {
    return { type: "dependency_gap", detail: dependency, impact: "必要依赖尚未确认" };
  }
  if (contextKnowledge) {
    const verdict = contextKnowledge.classify(fact);
    if (verdict?.state === "conflicted") return { type: "conflict_gap", detail: verdict.reason, impact: "当前观察与历史知识冲突" };
  }
  if (/(失败|反例|不可|避免|NO_ROUTE|超时|冲突|不建议)/i.test(fact?.statement ?? "")
    && (intent === "implementing" || intent === "modifying" || intent === "repeating")) {
    return { type: "failure_gap", detail: "历史失败/反例", impact: "可能避免重复探索或错误方案" };
  }
  return null;
}

/**
 * Derive at most max proposals from activated knowledge. A relevant fact is
 * not a Need by itself: at least one concrete gap reason, a task/decision
 * binding and applicability uncertainty are required.
 */
export function derivePotentialNeeds({
  facts = [], openNeeds = [], decisionFrame = null, contextKnowledge = null,
  intent = "none", config = {}, situation = "task", max = 2, idFactory = null, step = 0
} = {}) {
  if (!config?.enabled) return [];
  const taskText = normalizeSpace(decisionFrame?.objective ?? decisionFrame?.question ?? decisionFrame?.pendingDecision ?? "").slice(0, 600);
  if (taskText.length < 4) return [];
  if (config.requireDecisionBinding && !decisionFrame?.decisionKey && !decisionFrame?.pendingDecision && !decisionFrame?.objective) return [];
  const contextText = (contextKnowledge?.units ?? []).map((u) => u.text).join(" ").slice(-4000);
  const seen = new Set();
  const proposals = [];
  const open = openNeeds ?? [];
  for (const item of facts) {
    if (proposals.length >= max) break;
    const fact = factOf(item);
    if (!fact?.statement) continue;
    const key = candidateFactKey(fact);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    if (openNeedCovers(fact, open)) continue;
    const activation = Number.isFinite(item?.activation) ? item.activation : 1;
    if (activation < (config.minActivation ?? 0)) continue;
    const lexical = bigramContainment(taskText, fact.statement);
    const entities = new Set((decisionFrame?.entities ?? [])
      .map((e) => String(e?.value ?? e?.name ?? e ?? "").trim().toLowerCase())
      .filter(Boolean));
    const entityHit = (fact.entities ?? []).some((e) => entities.has(String(e).toLowerCase()))
      || [...entities].some((e) => String(fact.statement ?? "").toLowerCase().includes(e));
    if (lexical < (config.minRelevance ?? 0.25) && !entityHit) continue;
    const reason = reasonFor({ fact, contextKnowledge, contextText, taskText, intent });
    if (!reason) continue;
    const id = (idFactory ?? ((p) => p + "-" + sha1(key).slice(0, 10)))("potential");
    proposals.push({
      id,
      kind: "potential",
      status: "proposal",
      ruleId: "P-KNOWLEDGE",
      gap: { type: reason.type === "conflict_gap" ? "condition" : reason.type === "exception_gap" ? "counterexample" : "condition", description: reason.detail },
      question: `当前任务「${taskText.slice(0, 120)}」是否需要考虑：${reason.detail.slice(0, 160)}`,
      entities: [...new Set([...(fact.entities ?? []), ...(decisionFrame?.entities ?? [])])].slice(0, 8),
      binding: { decisionKey: decisionFrame?.decisionKey ?? null, objective: decisionFrame?.objective ?? null, situation },
      provenance: { factId: fact.id ?? null, factKey: key, nativeId: fact.nativeId ?? null, sourceUri: fact.sourceUri ?? null, activation },
      reason: reason.type,
      impact: reason.impact,
      uncertainty: "medium",
      risk: (config.injectionAuthority ?? "proposal_only") === "proposal_only"
        ? "潜在知识未经 P3 可靠性/适用性契约验证，只能作为提案"
        : "潜在知识仍需 P3 可靠性/适用性裁决，未裁决前不得注入",
      authority: config.injectionAuthority ?? "proposal_only",
      step,
      createdAt: Date.now()
    });
  }
  return proposals;
}

export function summarizePotential(proposals = []) {
  return {
    count: proposals.length,
    reasons: proposals.reduce((acc, p) => { acc[p.reason] = (acc[p.reason] ?? 0) + 1; return acc; }, {}),
    ids: proposals.map((p) => p.id)
  };
}
