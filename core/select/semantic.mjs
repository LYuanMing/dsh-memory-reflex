/**
 * Optional Tier-2 semantic assessor. Default is explicitly disabled: the
 * deterministic gap gate (D-001) remains the default authority. When enabled,
 * it can judge coverage, infer a pending decision, refine a need or assess a
 * fact set. Timeout, malformed JSON and non-2xx all fail open to "unknown";
 * nothing here is allowed to mark a fact covered on failure.
 */
import { sha1 } from "../util/hash.mjs";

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
  async requestJson({ system, user, cacheKey = null, signal } = {}) {
    if (!this.enabled) return { ok: false, error: "tier2_disabled", method: "disabled" };
    const key = cacheKey ? sha1(cacheKey) : null;
    if (key) {
      const cached = this.cacheGet(key);
      if (cached) return { ok: true, data: cached, method: "tier2", cached: true };
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error("timeout")), this.config.budgets.tier2TimeoutMs);
    const onAbort = () => controller.abort(signal?.reason ?? new Error("aborted"));
    signal?.addEventListener?.("abort", onAbort, { once: true });
    try {
      const apiKey = this.config.tier2.apiKeyEnv ? process.env[this.config.tier2.apiKeyEnv] : "";
      const messages = [{ role: "system", content: system }, { role: "user", content: user }];
      const ollama = this.config.tier2.apiStyle === "ollama";
      const body = ollama
        ? { model: this.config.tier2.model || "qwen3.5:4b", messages, stream: false, think: false, format: "json", options: { temperature: 0, num_predict: 220 } }
        : { model: this.config.tier2.model || "semantic-assessor", messages, temperature: 0 };
      const res = await this.fetchImpl(this.config.tier2.endpoint, {
        method: "POST",
        headers: { "content-type": "application/json", ...(apiKey ? { authorization: "Bearer " + apiKey } : {}) },
        body: JSON.stringify(body), signal: controller.signal
      });
      if (!res.ok) throw new Error("HTTP " + res.status);
      const json = await res.json();
      const text = ollama ? json?.message?.content ?? "" : json?.choices?.[0]?.message?.content ?? json?.content ?? "";
      const parsed = typeof text === "string" ? JSON.parse(text) : text;
      if (!parsed || typeof parsed !== "object") return { ok: false, error: "malformed_response", method: "tier2" };
      if (key) this.cacheSet(key, parsed);
      return { ok: true, data: parsed, method: "tier2", cached: false };
    } catch (error) {
      this.logger?.("tier2_failed", { error: String(error?.message ?? error) });
      return { ok: false, error: "fail_open", method: "tier2" };
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener?.("abort", onAbort);
    }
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
