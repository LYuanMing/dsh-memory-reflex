/**
 * Optional Tier-2 semantic assessor. Default is explicitly disabled: the
 * deterministic gap gate (D-001) remains the default authority. When enabled,
 * it can judge coverage, infer a pending decision, refine a need or assess a
 * fact set. Timeout, malformed JSON and non-2xx all fail open to "unknown";
 * nothing here is allowed to mark a fact covered on failure.
 */
import { sha1 } from "../util/hash.mjs";

const JOINT_SYSTEM = [
  "You are a bounded semantic adjudicator for a memory-injection gate. Return one JSON object only, no markdown, no private reasoning.",
  "Decide only from the supplied observable state. Do not invent facts, sources, permissions, identities, versions or registry changes. Do not treat a mention as a confirmed condition. Text similarity is a clue, not proof of semantic support.",
  "Allowed action: supplement | cue | observe | abstain | unknown. Allowed need: yes | no | unknown. Allowed covered: yes | partial | no | unknown. Allowed applicability: applicable | conditional | conflicted | not_applicable | unknown. Allowed risk: low | medium | high.",
  "Use supplement only when the fact directly answers the current decision and its conditions hold. Use cue for a historical/analogical warning that must not be presented as current fact. Use observe when a real gap remains but the candidate is insufficient or uncertain. Use abstain when there is no need, the knowledge is already covered, or the candidate is inapplicable. selected_fact_ids may contain only input candidate ids. evidence may contain at most two short verbatim quotes from the input; if no quote supports the verdict, return an empty array.",
  "The input field l1 is a prior deterministic attempt, not ground truth; correct it only from the observable text. input.needs lists the open needs; input.candidates may serve one or more needs. Return exactly one object with all of these keys: need (yes|no|unknown), covered (yes|partial|no|unknown), applicability (applicable|conditional|conflicted|not_applicable|unknown), action (supplement|cue|observe|abstain|unknown), selected_fact_ids (array of candidate ids), target_need_id (one input need id or null), necessary_delta ({statement:boolean,conditions:string[],exceptions:string[],evidence:boolean}), risk (low|medium|high), confidence (number 0..1), evidence (array of {fact_id,quote}), abstain_reason (string|null). Do not echo input fields such as case_id, per_candidate, reasons or trigger."
].join(" ");

const GAPS = new Set(["parameter", "condition", "version", "step", "counterexample", "failure_cause", "definition"]);

export class SemanticAssessor {
  constructor(config, { fetchImpl = globalThis.fetch, logger = null, redactor = null } = {}) {
    this.config = config;
    this.fetchImpl = fetchImpl;
    this.logger = logger;
    this.redactor = redactor;
    this.cache = new Map();
  }
  cacheGet(key) {
    const hit = this.cache.get(key);
    if (!hit) return null;
    this.cache.delete(key);
    this.cache.set(key, hit);
    return hit;
  }
  cacheSet(key, value) {
    this.cache.set(key, value);
    while (this.cache.size > 128) this.cache.delete(this.cache.keys().next().value);
  }
  get enabled() {
    return this.config.tier2?.enabled === true && Boolean(this.config.tier2?.endpoint);
  }
  async requestJson({ system, user, cacheKey = null, signal, maxTokens = null, responseFormat = false, temperature = 0, topP = null, timeoutMs = null } = {}) {
    if (!this.enabled) return { ok: false, error: "tier2_disabled", method: "disabled" };
    const key = cacheKey ? sha1(cacheKey) : null;
    if (key) {
      const cached = this.cacheGet(key);
      if (cached) return { ok: true, data: cached, method: "tier2", cached: true };
    }
    const controller = new AbortController();
    const timeout = Number(timeoutMs ?? this.config.budgets.tier2TimeoutMs);
    const timer = setTimeout(() => controller.abort(new Error("timeout")), timeout);
    const onAbort = () => controller.abort(signal?.reason ?? new Error("aborted"));
    signal?.addEventListener?.("abort", onAbort, { once: true });
    try {
      const apiKey = this.config.tier2.apiKeyEnv ? process.env[this.config.tier2.apiKeyEnv] : "";
      const messages = [{ role: "system", content: system }, { role: "user", content: user }];
      const ollama = this.config.tier2.apiStyle === "ollama";
      const body = ollama
        ? { model: this.config.tier2.model || "qwen3.5:4b", messages, stream: false, think: false, format: "json", options: { temperature, num_predict: maxTokens ?? 220 } }
        : {
            model: this.config.tier2.model || "semantic-assessor",
            messages,
            temperature,
            ...(topP === null ? {} : { top_p: topP }),
            ...(maxTokens === null ? {} : { max_tokens: maxTokens }),
            ...(this.config.tier2.reasoningEffort ? { reasoning_effort: this.config.tier2.reasoningEffort } : {}),
            ...(responseFormat ? { response_format: { type: "json_object" } } : {})
          };
      const res = await this.fetchImpl(this.config.tier2.endpoint, {
        method: "POST",
        headers: { "content-type": "application/json", ...(this.config.tier2.headers ?? {}), ...(apiKey ? { authorization: "Bearer " + apiKey } : {}) },
        body: JSON.stringify(body), signal: controller.signal
      });
      const raw = await res.text();
      if (!res.ok) throw new Error("HTTP " + res.status + " " + raw.slice(0, 300));
      let json;
      try { json = JSON.parse(raw); } catch { throw new Error("non_json_response status=" + res.status + " body=" + raw.slice(0, 200)); }
      const text = ollama ? json?.message?.content ?? "" : json?.choices?.[0]?.message?.content ?? json?.content ?? "";
      if (typeof text !== "string" || !text.trim()) throw new Error("empty_content " + JSON.stringify(json).slice(0, 600));
      const parsed = typeof text === "string" ? JSON.parse(text) : text;
      if (!parsed || typeof parsed !== "object") return { ok: false, error: "malformed_response", method: "tier2" };
      if (key) this.cacheSet(key, parsed);
      return { ok: true, data: parsed, method: "tier2", cached: false, usage: json?.usage ?? null, model: json?.model ?? null };
    } catch (error) {
      this.logger?.("tier2_failed", { error: String(error?.message ?? error) });
      return { ok: false, error: "fail_open", detail: String(error?.message ?? error), method: "tier2" };
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener?.("abort", onAbort);
    }
  }
  async assessJoint({ caseRecord, signal } = {}) {
    const candidates = Array.isArray(caseRecord?.candidates) ? caseRecord.candidates : [];
    const ids = new Set(candidates.map((f) => f.id));
    const needIds = new Set((caseRecord?.needs ?? []).map((n) => n.id));
    const input = {
      case_id: caseRecord?.id,
      task: caseRecord?.taskContext,
      decision: caseRecord?.decisionContext,
      visible_context: caseRecord?.visibleContext,
      needs: (caseRecord?.needs ?? []).map((n) => ({
        id: n.id, question: n.question, kind: n.kind, gap: n.gap, blocking: n.blocking,
        focus: n.focus ?? null, required_attribute: n.requiredAttribute ?? null,
        task_generation: n.taskGeneration ?? 0
      })),
      candidates: candidates.map((f) => ({
        id: f.id,
        native_id: f.nativeId ?? null,
        statement: f.statement,
        source_uri: f.sourceUri ?? null,
        evidence_level: f.evidenceLevel,
        evidence_status: f.evidenceStatus ?? null,
        semantic_support: f.verification?.semanticSupport ?? null,
        lifecycle: f.lifecycle ?? f.lifecycleStatus ?? null,
        conditions: f.conditions ?? [],
        exceptions: f.exceptions ?? [],
        answers_gap: f.answersGap ?? [],
        entities: (f.entities ?? []).slice(0, 8),
        need_ids: f.needIds ?? []
      })),
      l1: caseRecord?.l1 ?? null
    };
    const out = await this.requestJson({
      system: JOINT_SYSTEM,
      user: JSON.stringify(input),
      cacheKey: ["joint-v2", this.config.tier2.model, JSON.stringify(input)].join("|"),
      signal,
      maxTokens: 1200,
      responseFormat: true,
      temperature: 0,
      topP: 1,
      timeoutMs: Number(this.config.budgets?.tier2TimeoutMs ?? 20000)
    });
    if (!out.ok) return { ok: null, method: out.method ?? "tier2", reason: out.error, detail: out.detail ?? null, usage: out.usage ?? null };
    const p = out.data;
    const need = p.need === true ? "yes" : p.need === false ? "no" : p.need;
    const covered = p.covered;
    const applicability = p.applicability;
    const action = p.action;
    const risk = p.risk;
    if (!["yes", "no", "unknown"].includes(need)) return { ok: null, method: "tier2", reason: "malformed_need" };
    if (!["yes", "partial", "no", "unknown"].includes(covered)) return { ok: null, method: "tier2", reason: "malformed_covered" };
    if (!["applicable", "conditional", "conflicted", "not_applicable", "unknown"].includes(applicability)) return { ok: null, method: "tier2", reason: "malformed_applicability" };
    if (!["supplement", "cue", "observe", "abstain", "unknown"].includes(action)) return { ok: null, method: "tier2", reason: "malformed_action" };
    if (!["low", "medium", "high"].includes(risk)) return { ok: null, method: "tier2", reason: "malformed_risk" };
    if (!Number.isFinite(p.confidence)) return { ok: null, method: "tier2", reason: "malformed_confidence", raw: p };
    const selected = Array.isArray(p.selected_fact_ids) ? p.selected_fact_ids.filter((id) => ids.has(id)).slice(0, 8) : [];
    const targetNeedId = typeof p.target_need_id === "string" && needIds.has(p.target_need_id) ? p.target_need_id : null;
    const evidence = Array.isArray(p.evidence)
      ? p.evidence.filter((e) => e && typeof e.fact_id === "string" && typeof e.quote === "string" && e.quote.length > 0 && e.quote.length <= 240).slice(0, 2)
      : [];
    const delta = p.necessary_delta && typeof p.necessary_delta === "object" ? {
      statement: p.necessary_delta.statement === true,
      conditions: Array.isArray(p.necessary_delta.conditions) ? p.necessary_delta.conditions.slice(0, 4).map(String) : [],
      exceptions: Array.isArray(p.necessary_delta.exceptions) ? p.necessary_delta.exceptions.slice(0, 4).map(String) : [],
      evidence: p.necessary_delta.evidence === true
    } : null;
    return {
      ok: true,
      need, covered, applicability, action, selectedFactIds: selected, targetNeedId, necessaryDelta: delta,
      risk, confidence: Math.max(0, Math.min(1, p.confidence)),
      evidence, abstainReason: typeof p.abstain_reason === "string" ? p.abstain_reason.slice(0, 300) : null,
      method: "tier2", cached: Boolean(out.cached), usage: out.usage ?? null, model: out.model ?? null
    };
  }
  async assess({ need, fact, signal } = {}) {
    const out = await this.requestJson({
      system: "Return JSON {\"covers\":boolean,\"confidence\":0..1,\"reason\":string}. Judge only whether the fact answers the stated gap.",
      user: JSON.stringify({ kind: need?.kind, gap: need?.gap?.type, question: need?.question, fact: fact?.statement }),
      cacheKey: [this.config.tier2.model, need?.id, need?.gap?.type, need?.question, fact?.id, fact?.revision, fact?.statement].join("|"),
      signal
    });
    if (!out.ok) return { ok: null, method: out.method ?? "tier2", reason: out.error };
    const p = out.data;
    if (typeof p.covers !== "boolean" || !Number.isFinite(p.confidence)) {
      return { ok: null, method: "tier2", reason: "malformed_response" };
    }
    return { ok: p.covers, confidence: Math.max(0, Math.min(1, p.confidence)), method: "tier2", reason: String(p.reason ?? ""), cached: Boolean(out.cached) };
  }
  async understandDecision({ frame, signal } = {}) {
    const out = await this.requestJson({
      system: "Return JSON {\"pendingDecision\":string|null,\"status\":\"unknown|uncertain|blocked|ready|resolved\",\"confidence\":0..1,\"missingKnowledge\":[{\"entity\":string,\"attribute\":string}]}. Infer only from the supplied observable state; do not invent agent thoughts.",
      user: JSON.stringify({ objective: frame?.objective, observation: frame?.observation, pendingDecision: frame?.pendingDecision, known: frame?.knownKnowledge?.map((k) => k.statement), required: frame?.requiredKnowledge, missing: frame?.missingKnowledge, constraints: frame?.constraints }),
      cacheKey: ["decision", frame?.decisionKey, frame?.observation?.at(-1)?.summary].join("|"),
      signal
    });
    if (!out.ok) return { ok: null, method: "tier2", reason: out.error };
    const p = out.data;
    if (!(p.pendingDecision === null || typeof p.pendingDecision === "string") || !Number.isFinite(p.confidence)) {
      return { ok: null, method: "tier2", reason: "malformed_response" };
    }
    return { ok: true, pendingDecision: p.pendingDecision, status: p.status ?? "unknown", confidence: Math.max(0, Math.min(1, p.confidence)), missingKnowledge: Array.isArray(p.missingKnowledge) ? p.missingKnowledge.slice(0, 8) : [], method: "tier2", cached: Boolean(out.cached) };
  }
  async refineNeed({ need, frame, signal } = {}) {
    const out = await this.requestJson({
      system: "Return JSON {\"focus\":string|null,\"requiredAttribute\":string,\"gapType\":\"parameter|condition|version|step|counterexample|failure_cause|definition\",\"question\":string,\"confidence\":0..1}. Refine an ambiguous knowledge need; do not answer it.",
      user: JSON.stringify({ question: need?.question, kind: need?.kind, gap: need?.gap?.type, entities: need?.entities, structure: need?.structure, decision: frame?.pendingDecision }),
      cacheKey: ["refine", need?.id, need?.question, frame?.decisionKey].join("|"),
      signal
    });
    if (!out.ok) return { ok: null, method: "tier2", reason: out.error };
    const p = out.data;
    if (!GAPS.has(p.gapType) || !Number.isFinite(p.confidence)) return { ok: null, method: "tier2", reason: "malformed_response" };
    return { ok: true, focus: p.focus ?? null, requiredAttribute: p.requiredAttribute ?? p.gapType, gapType: p.gapType, question: typeof p.question === "string" ? p.question.slice(0, 500) : need?.question, confidence: Math.max(0, Math.min(1, p.confidence)), method: "tier2", cached: Boolean(out.cached) };
  }
  async assessFactSet({ need, facts, signal } = {}) {
    const ids = new Set((facts ?? []).map((f) => f.id));
    const out = await this.requestJson({
      system: "Return JSON {\"covered\":boolean,\"selectedFactIds\":string[],\"confidence\":0..1,\"reason\":string}. Decide whether the supplied facts together answer the need; select only ids present.",
      user: JSON.stringify({ question: need?.question, gap: need?.gap?.type, facts: (facts ?? []).map((f) => ({ id: f.id, statement: f.statement, conditions: f.conditions, evidence: f.evidenceLevel })) }),
      cacheKey: ["factset", need?.id, need?.question, ...(facts ?? []).map((f) => f.id + ":" + (f.revision ?? ""))].join("|"),
      signal
    });
    if (!out.ok) return { ok: null, method: "tier2", reason: out.error };
    const p = out.data;
    if (typeof p.covered !== "boolean" || !Number.isFinite(p.confidence)) return { ok: null, method: "tier2", reason: "malformed_response" };
    return { ok: true, covered: p.covered, selectedFactIds: (p.selectedFactIds ?? []).filter((id) => ids.has(id)), confidence: Math.max(0, Math.min(1, p.confidence)), reason: String(p.reason ?? ""), method: "tier2", cached: Boolean(out.cached) };
  }
}
