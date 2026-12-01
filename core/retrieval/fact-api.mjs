import { factIdentity } from "../facts/identity.mjs";
import { classifyAssertion } from "../facts/assertion.mjs";
import { inferGapKinds, extractEntities } from "../facts/parser.mjs";
import { detectCondition, detectException, detectHedge, detectNegation } from "../util/text.mjs";
import { isWithinScope, normalizeUri } from "../security/scope.mjs";
import { sha1 } from "../util/hash.mjs";
import { RetrievalError } from "../errors.mjs";
import { factSemantics } from "../facts/semantics.mjs";

/**
 * Read-only client for the memory_ops Fact Query API (fact-api-v1).
 *
 * The Fact API is an optional enhancement over native topic recall. It can
 * return atomic facts that never entered the topic Top-K, but every record is
 * re-checked for project scope, source freshness and identity before it can
 * enter the selector. A stale or out-of-scope record is a refusal, not a
 * candidate. On timeout/401/403/5xx the caller falls back to native recall;
 * credentials are never guessed or bypassed.
 */
export const FACT_API_VERSION = "fact-api-v1";
export const FACT_API_V2_VERSION = "fact-api-v2";

function statusOf(value) {
  return String(value ?? "").toLowerCase();
}

const EVIDENCE_ALIASES = {
  configuration: "config",
  "static_code": "static",
  "user_report": "reported",
  "open_question": "unverified",
  hypothesis: "assumption"
};
export function evidenceLevelFromApi(value) {
  const base = statusOf(value).split(":")[0];
  const allowed = new Set(["verified", "static", "config", "decision", "observation", "conclusion", "assumption", "reported", "unverified", "inference"]);
  const mapped = EVIDENCE_ALIASES[base] ?? base;
  return allowed.has(mapped) ? mapped : "observation";
}

export function conditionsFromApi(value) {
  const out = [];
  if (!value || typeof value !== "object") return out;
  for (const [key, values] of Object.entries(value)) {
    for (const v of Array.isArray(values) ? values : [values]) {
      const text = String(v ?? "").trim();
      if (text) out.push(key + "=" + text);
    }
  }
  return out;
}

/**
 * Convert one Fact API record into the internal fact shape. Returning null is
 * deliberate: malformed records, wildcard scope and stale sources are refused
 * instead of being repaired into something injectable.
 */
export function factFromApiRecord(record, { scopeUri, allowStale = false, requireFresh = true, generation = null } = {}) {
  if (!record || typeof record !== "object") return { ok: false, reason: "not_object" };
  const uri = normalizeUri(record.topic_uri ?? "");
  if (!uri || !isWithinScope(uri, scopeUri)) return { ok: false, reason: "scope_mismatch", uri: record.topic_uri ?? null };
  const nativeId = String(record.local_fact_id ?? "").trim();
  const statement = String(record.statement ?? "").trim();
  if (!nativeId || !statement) return { ok: false, reason: "malformed_record" };
  const status = statusOf(record.source_status);
  if (status === "stale" && !allowStale) return { ok: false, reason: "stale_source", uri, nativeId, sourceStatus: status };
  if (requireFresh && status !== "fresh") return { ok: false, reason: "freshness_unknown", uri, nativeId, sourceStatus: status || "unknown" };
  const sourceRevision = record.source_revision && typeof record.source_revision === "object" ? record.source_revision : {};
  const docRevision = String(sourceRevision.sha256 ?? sourceRevision.version ?? sha1(statement));
  const identity = factIdentity({ nativeId, scopeUri, uri, docRevision, statement });
  const evidenceLevel = evidenceLevelFromApi(record.evidence_level);
  const tags = [];
  const conditions = conditionsFromApi(record.conditions);
  const fact = {
    id: identity.id,
    nativeId,
    revision: identity.revision,
    native: true,
    factUid: record.fact_uid ?? null,
    statement,
    tags,
    evidenceLevel,
    evidenceLevels: [evidenceLevel],
    evidenceStatus: String(record.evidence_level ?? evidenceLevel),
    conditions,
    exceptions: detectException(statement) ? [statement] : [],
    answersGap: inferGapKinds(statement, tags),
    entities: extractEntities(statement),
    relations: [],
    requires: [],
    sourceUri: uri,
    scopeUri,
    docRevision,
    lifecycleStatus: record.lifecycle_status ?? record.status ?? "unknown",
    resolutionStatus: statusOf(record.resolution_status) || "unknown",
    eligibility: null,
    eligibilityStatus: null,
    riskOverlay: null,
    riskRevision: null,
    supersedes: record.supersedes ?? [],
    supersededBy: record.superseded_by ?? [],
    sourceStatus: status,
    assertionType: classifyAssertion(statement, { tags }),
    negation: detectNegation(statement),
    hedge: detectHedge(statement),
    fetchedAt: Date.now(),
    origin: "fact-api",
    apiGeneration: generation ? String(generation) : null,
    // Memory Ops 1.0 projection (read-only). Neither field is authoritative:
    // the Topic markdown and the Memory Ops registry remain the authority.
    semantics: record.semantics ?? null,
    ksc: record.ksc ?? null
  };
  return { ok: true, fact };
}

const KSC_EVIDENCE = {
  verified: "verified",
  static_checked: "static",
  user_reported: "reported",
  user_decided: "decision",
  unverified: "unverified",
  disproved: "unverified",
  unknown: "unverified"
};

function stripFactPrefix(text) {
  return String(text ?? "").replace(/^-\s*F\d+\s*\[[^\]]*\]\s*/, "").trim();
}

export function evidenceLevelFromKsc(value) {
  return KSC_EVIDENCE[statusOf(value)] ?? "observation";
}

export function conditionsFromKsc(assertion) {
  const out = [];
  for (const key of ["shared_conditions", "local_conditions"]) {
    for (const item of conditionsFromApi(assertion?.[key])) out.push(item);
  }
  for (const exc of assertion?.exceptions ?? []) {
    const text = String(exc ?? "").trim();
    if (text) out.push("exception=" + text);
  }
  return [...new Set(out)];
}

/**
 * Convert one KSC assertion (fact-api-v2) into the internal fact shape.
 *
 * The assertion is the atomic unit; the source fact keeps the original Topic
 * line for display and evidence binding. Every source topic must remain inside
 * the caller scope. KSC lifecycle/eligibility/resolution are preserved so the
 * Knowledge Validity Gate, not this converter, decides usability.
 */
export function assertionToFact(assertion, { scopeUri, generation = null, relationRevision = null, semanticCheckpoint = null, corpusCompleteness = null } = {}) {
  if (!assertion || typeof assertion !== "object") return { ok: false, reason: "not_object" };
  const assertionId = String(assertion.assertion_id ?? "").trim();
  const revision = Number(assertion.assertion_revision ?? 0);
  const sourceFacts = Array.isArray(assertion.source_facts) ? assertion.source_facts : [];
  if (!assertionId || !sourceFacts.length) return { ok: false, reason: "malformed_assertion" };
  const sources = [];
  for (const source of sourceFacts) {
    const uri = normalizeUri(source?.topic_uri ?? source?.source_uri ?? "");
    if (!uri || !isWithinScope(uri, scopeUri)) {
      return { ok: false, reason: "scope_mismatch", uri: source?.topic_uri ?? null, assertionId };
    }
    sources.push({ ...source, normalizedUri: uri });
  }
  const primary = sources[0];
  const statement = stripFactPrefix(primary.original_text) || String(assertion.claim?.text ?? "").trim();
  if (!statement) return { ok: false, reason: "malformed_assertion", assertionId };
  const sourceRevision = primary.source_revision && typeof primary.source_revision === "object" ? primary.source_revision : {};
  const docRevision = String(sourceRevision.sha256 ?? sourceRevision.version ?? sha1(statement));
  const lifecycleStatus = statusOf(assertion.lifecycle_status) || "unknown";
  const eligibilityStatus = statusOf(assertion.eligibility?.status ?? assertion.eligibility_status);
  const risk = assertion.risk ?? null;
  const riskLevel = risk?.blocked_for_current === true ? "block" : null;
  const claim = assertion.claim && typeof assertion.claim === "object" ? assertion.claim : {};
  const entities = extractEntities(statement);
  const owner = String(claim.owner ?? "").trim();
  if (owner && !["_unknown", "unknown", "null"].includes(owner.toLowerCase()) && !entities.includes(owner)) entities.push(owner);
  const conditions = conditionsFromKsc(assertion);
  const evidenceLevel = evidenceLevelFromKsc(assertion.evidence_status);
  const ksc = {
    contractVersion: "ksc-1.0",
    source: "fact-api-v2",
    sourceFactUid: primary.fact_uid ?? null,
    knowledgeKey: assertion.knowledge_key ?? null,
    assertionId,
    assertionRevision: String(revision),
    sourceRevision: docRevision,
    text: String(claim.text ?? statement),
    assertionType: assertion.assertion_type ?? null,
    conditions,
    evidence: (assertion.evidence_refs ?? []).slice(0, 8).map((e) => ({ evidenceId: e.evidence_id ?? null, sourceUri: e.source_uri ?? null, sourceRevision: e.source_revision?.sha256 ?? null })),
    evidenceLevel,
    lifecycle: {
      status: lifecycleStatus,
      basis: assertion.lifecycle_basis ?? null,
      validFrom: assertion.valid_from ?? null,
      validUntil: assertion.valid_to ?? null
    },
    resolutionStatus: statusOf(assertion.resolution_status) || "unknown",
    eligibility: eligibilityStatus === "eligible" ? true : eligibilityStatus === "ineligible" ? false : null,
    eligibilityStatus: eligibilityStatus || null,
    riskOverlay: riskLevel ? { level: "block", blockedForCurrent: true } : null,
    riskRevision: assertion.risk_revision == null ? null : String(assertion.risk_revision),
    supersession: {
      supersededBy: [assertion.superseded_by ?? []].flat().filter(Boolean).map(String),
      supersedes: [assertion.supersedes ?? []].flat().filter(Boolean).map(String),
      successor: assertion.successor ?? null
    },
    registryGeneration: generation ? String(generation) : null,
    relationRevision: relationRevision == null ? null : String(relationRevision),
    indexCheckpoint: semanticCheckpoint ? String(semanticCheckpoint) : null,
    corpusCompleteness: corpusCompleteness ?? null
  };
  const fact = {
      id: assertionId,
      nativeId: primary.local_fact_id ?? null,
      revision: assertionId + "@" + String(revision),
      assertionRevision: revision,
      native: true,
      factUid: primary.fact_uid ?? null,
      statement,
      tags: [],
      evidenceLevel,
      evidenceLevels: [evidenceLevel],
      evidenceStatus: String(assertion.evidence_status ?? evidenceLevel),
      conditions,
      exceptions: (assertion.exceptions ?? []).map(String),
      answersGap: inferGapKinds(statement, []),
      entities,
      relations: [],
      requires: [],
      sourceUri: primary.normalizedUri,
      scopeUri,
      docRevision,
      lifecycleStatus,
      validFrom: assertion.valid_from ?? null,
      validUntil: assertion.valid_to ?? null,
      supersedes: [assertion.supersedes ?? []].flat().filter(Boolean).map(String),
      supersededBy: [assertion.superseded_by ?? []].flat().filter(Boolean).map(String),
      sourceStatus: statusOf(assertion.source_status) || "unknown",
      assertionType: classifyAssertion(statement, { tags: [] }),
      negation: Number(claim.polarity ?? 1) < 0 || detectNegation(statement),
      hedge: detectHedge(statement),
      fetchedAt: Date.now(),
      origin: "fact-api",
      apiGeneration: generation ? String(generation) : null,
      registryGeneration: generation ? String(generation) : null,
      relationRevision: relationRevision == null ? null : String(relationRevision),
      resolutionStatus: ksc.resolutionStatus,
      eligibility: ksc.eligibility,
      eligibilityStatus: ksc.eligibilityStatus,
      riskOverlay: ksc.riskOverlay,
      riskRevision: ksc.riskRevision,
      apiVersion: "v2",
      semantics: {
        subject: owner || null,
        owner: owner && owner !== "_unknown" ? owner : null,
        attribute: claim.predicate ?? null,
        attributes: claim.predicate ? [claim.predicate] : [],
        value: claim.value ?? null,
        unit: claim.unit ?? null,
        valueKind: claim.value_kind ?? null,
        polarity: claim.polarity ?? 1,
        text: claim.text ?? statement
      },
      ksc
    };
  fact.semantics = factSemantics(fact);
  return { ok: true, fact };
}

export class FactApiClient {
  constructor({
    baseUrl = "http://127.0.0.1:1940", apiKey = "", apiKeyEnv = "FACT_API_KEY",
    timeoutMs = 1200, scopeUri, allowStale = false, requireFresh = true,
    fetchImpl = globalThis.fetch, maxFacts = 40,
    expectedGeneration = null, requireValidated = true, requireReadOnly = true,
    healthTtlMs = 60_000, apiVersion = "v2", requireCurrentSnapshot = true
  } = {}) {
    this.baseUrl = baseUrl;
    this.configKey = apiKey;
    this.apiKeyEnv = apiKeyEnv;
    this.timeoutMs = timeoutMs;
    this.scopeUri = scopeUri;
    this.allowStale = allowStale;
    this.requireFresh = requireFresh;
    this.fetchImpl = fetchImpl;
    this.maxFacts = maxFacts;
    this.expectedGeneration = String(expectedGeneration ?? "").trim() || null;
    this.requireValidated = Boolean(requireValidated);
    this.requireReadOnly = Boolean(requireReadOnly);
    this.healthTtlMs = Number.isFinite(healthTtlMs) ? Math.max(0, healthTtlMs) : 60_000;
    this.apiVersion = apiVersion === "v2" ? "v2" : "v1";
    this.requireCurrentSnapshot = Boolean(requireCurrentSnapshot);
    this.failures = 0;
    this.lastError = null;
    this.lastHealth = null;
    this.healthCheckedAt = 0;
  }
  get enabled() { return Boolean(this.baseUrl && this.scopeUri); }
  credentials() {
    return this.configKey || (this.apiKeyEnv ? process.env[this.apiKeyEnv] : "") || "";
  }
  headers() {
    const h = { accept: "application/json" };
    const key = this.credentials();
    if (key) h["x-api-key"] = key;
    return h;
  }
  async request(path, { query = null, timeoutMs, signal } = {}) {
    if (!this.enabled) throw new RetrievalError("fact api is not configured");
    const url = new URL(path, this.baseUrl);
    if (query) for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== null) url.searchParams.set(k, String(v));
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error("timeout")), timeoutMs ?? this.timeoutMs);
    const onAbort = () => controller.abort(signal.reason ?? new Error("aborted"));
    if (signal) {
      if (signal.aborted) controller.abort(signal.reason);
      else signal.addEventListener("abort", onAbort, { once: true });
    }
    try {
      const res = await this.fetchImpl(url, { method: "GET", headers: this.headers(), signal: controller.signal });
      const text = await res.text();
      if (!res.ok) {
        this.failures++;
        this.lastError = "HTTP " + res.status;
        throw new RetrievalError("fact api GET " + url.pathname + " failed: HTTP " + res.status, { status: res.status, body: text.slice(0, 200) });
      }
      try { return text ? JSON.parse(text) : null; } catch { throw new RetrievalError("fact api returned non-JSON", { path: url.pathname }); }
    } catch (error) {
      if (error instanceof RetrievalError) throw error;
      this.failures++;
      this.lastError = error?.message ?? String(error);
      throw new RetrievalError("fact api request failed: " + this.lastError, { path });
    } finally {
      clearTimeout(timer);
      if (signal) signal.removeEventListener?.("abort", onAbort);
    }
  }
  async health() { return this.request(this.apiVersion === "v2" ? "/v2/health" : "/v1/health"); }
  /**
   * A Fact API is only usable when its registry is validated, read-only, and
   * (when configured) the generation the caller expects. This is a readiness
   * gate, not a search heuristic: a generation mismatch must degrade to native
   * recall instead of silently mixing records from two registry generations.
   */
  async ensureReady({ timeoutMs, signal, force = false } = {}) {
    const now = Date.now();
    if (!force && this.lastHealth && now - this.healthCheckedAt < this.healthTtlMs) return this.lastHealth;
    const payload = await this.health({ timeoutMs, signal });
    const registry = payload?.registry ?? {};
    const v2 = this.apiVersion === "v2";
    const generation = String(v2 ? (payload?.registry_generation ?? registry.generation) : (registry.generated_at ?? "")).trim() || null;
    const readOnly = registry.read_only === true || payload?.read_only === true;
    const schemaOk = v2 ? (payload?.schema_version === FACT_API_V2_VERSION) : true;
    const validated = v2 ? (schemaOk && registry.ok === true && readOnly) : registry.validated === true;
    const snapshotStatus = v2 ? String(payload?.snapshot_status ?? "unknown") : null;
    if (this.requireValidated && !validated) {
      throw new RetrievalError("fact api registry is not validated", { code: "fact_api_not_ready", reason: schemaOk ? "not_validated" : "schema_mismatch", generation });
    }
    if (this.requireReadOnly && !readOnly) {
      throw new RetrievalError("fact api is not read-only", { code: "fact_api_not_ready", reason: "not_read_only", generation });
    }
    if (v2 && this.requireCurrentSnapshot && snapshotStatus !== "current") {
      throw new RetrievalError("fact api KSC snapshot is not current", { code: "fact_api_not_ready", reason: "snapshot_" + snapshotStatus, generation });
    }
    if (this.expectedGeneration && generation !== this.expectedGeneration) {
      throw new RetrievalError("fact api registry generation mismatch", {
        code: "fact_api_generation_mismatch",
        expected: this.expectedGeneration,
        actual: generation
      });
    }
    this.lastHealth = {
      apiVersion: payload?.schema_version ?? payload?.api_version ?? null,
      generation,
      validated,
      readOnly,
      snapshotStatus,
      relationRevision: v2 ? (payload?.relation_revision ?? registry.relation_revision ?? null) : null,
      semanticCheckpoint: v2 ? (payload?.semantic_checkpoint ?? registry.semantic_checkpoint ?? null) : null,
      corpusCompleteness: v2 ? (payload?.corpus_completeness ?? registry.corpus_completeness ?? "unknown") : null,
      assertions: v2 ? Number(payload?.counts?.assertions ?? registry?.counts?.assertions ?? 0) : null,
      riskRevision: v2 ? (payload?.risk_revision ?? registry?.risk_revision ?? null) : null,
      capabilities: {
        assertionSearch: v2, currentResolution: v2, history: v2, successor: v2,
        eligibility: v2, relations: v2, risk: v2, knowledgeValidity: v2
      },
      facts: Number(registry?.counts?.facts ?? payload?.counts?.facts ?? 0),
      topics: Number(registry?.counts?.topics ?? payload?.counts?.topics ?? 0),
      checkedAt: new Date(now).toISOString()
    };
    this.healthCheckedAt = now;
    return this.lastHealth;
  }
  async searchFacts({ query, limit = this.maxFacts, includeStale = this.allowStale, timeoutMs, signal, scopeUri = this.scopeUri, includeHistorical = false } = {}) {
    const q = String(query ?? "").trim();
    if (!q) return { facts: [], refused: [], total: 0, query: null };
    if (!scopeUri) throw new RetrievalError("fact api scope is not configured");
    await this.ensureReady({ timeoutMs, signal });
    const generation = this.lastHealth?.generation ?? null;
    if (this.apiVersion === "v2") {
      // Do not filter by lifecycle at retrieval time. KSC unknown/conditional
      // assertions are legitimate candidates (and dominate real snapshots);
      // the validity gate decides whether each one may be used for this task.
      // Filtering to status=current here made unknown facts unreachable before
      // the gate could see them.
      const payload = await this.request("/v2/assertions", {
        query: { q, limit, topic_prefix: scopeUri },
        timeoutMs, signal
      });
      return this.toFactsV2(payload, { scopeUri, generation });
    }
    const payload = await this.request("/v1/facts", {
      query: {
        q, limit, include_stale: includeStale ? "true" : "false", status: "current",
        topic_prefix: scopeUri
      },
      timeoutMs, signal
    });
    return this.toFacts(payload, { scopeUri, generation });
  }
  async resolve(topicUri, localFactId, { timeoutMs, signal, scopeUri = null } = {}) {
    await this.ensureReady({ timeoutMs, signal });
    const generation = this.lastHealth?.generation ?? null;
    if (this.apiVersion === "v2") {
      const payload = await this.request("/v2/assertions/resolve", { query: { topic_uri: topicUri, local_fact_id: localFactId }, timeoutMs, signal });
      return this.toFactsV2(payload, { generation, ...(scopeUri ? { scopeUri } : {}) });
    }
    const payload = await this.request("/v1/facts/resolve", { query: { topic_uri: topicUri, local_fact_id: localFactId }, timeoutMs, signal });
    return this.toFacts(payload);
  }
  async getFact(uid, { timeoutMs, signal } = {}) {
    await this.ensureReady({ timeoutMs, signal });
    const generation = this.lastHealth?.generation ?? null;
    if (this.apiVersion === "v2") {
      const payload = await this.request("/v2/assertions/" + encodeURIComponent(uid), { timeoutMs, signal });
      return this.toFactsV2(payload, { generation });
    }
    const payload = await this.request("/v1/facts/" + encodeURIComponent(uid), { timeoutMs, signal });
    return this.toFacts(payload);
  }
  async assertionById(assertionId, { timeoutMs, signal } = {}) {
    if (this.apiVersion !== "v2") throw new RetrievalError("KSC assertion routes require apiVersion=v2");
    await this.ensureReady({ timeoutMs, signal });
    return this.request("/v2/assertions/" + encodeURIComponent(assertionId), { timeoutMs, signal });
  }
  async assertionCurrent(knowledgeKey, { conditions = null, asOf = null, timeoutMs, signal } = {}) {
    if (this.apiVersion !== "v2") throw new RetrievalError("KSC assertion routes require apiVersion=v2");
    await this.ensureReady({ timeoutMs, signal });
    return this.request("/v2/assertions/current", { query: { knowledge_key: knowledgeKey, conditions, as_of: asOf }, timeoutMs, signal });
  }
  async assertionHistory(assertionId, { asOf = null, timeoutMs, signal } = {}) {
    if (this.apiVersion !== "v2") throw new RetrievalError("KSC assertion routes require apiVersion=v2");
    await this.ensureReady({ timeoutMs, signal });
    return this.request("/v2/assertions/history", { query: { assertion_id: assertionId, as_of: asOf }, timeoutMs, signal });
  }
  async assertionRelations(assertionId, { direction = "both", type = null, timeoutMs, signal } = {}) {
    if (this.apiVersion !== "v2") throw new RetrievalError("KSC assertion routes require apiVersion=v2");
    await this.ensureReady({ timeoutMs, signal });
    return this.request("/v2/assertions/relations", { query: { assertion_id: assertionId, direction, type }, timeoutMs, signal });
  }
  async assertionRisk(assertionId, { asOf = null, timeoutMs, signal } = {}) {
    if (this.apiVersion !== "v2") throw new RetrievalError("KSC assertion routes require apiVersion=v2");
    await this.ensureReady({ timeoutMs, signal });
    return this.request("/v2/assertions/risk", { query: { assertion_id: assertionId, as_of: asOf }, timeoutMs, signal });
  }
  async assertionEligibility(assertionId, { use = "current_value", conditions = null, asOf = null, timeoutMs, signal } = {}) {
    if (this.apiVersion !== "v2") throw new RetrievalError("KSC assertion routes require apiVersion=v2");
    await this.ensureReady({ timeoutMs, signal });
    return this.request("/v2/eligibility", { query: { assertion_id: assertionId, use, conditions, as_of: asOf }, timeoutMs, signal });
  }
  async successorFor(assertion, { timeoutMs, signal } = {}) {
    if (this.apiVersion !== "v2") return null;
    const successor = assertion?.successor ?? null;
    const successorId = successor && typeof successor === "object" ? successor.assertion_id : (successor ? String(successor) : null);
    if (successorId) {
      const payload = await this.assertionById(successorId, { timeoutMs, signal });
      if (!payload?.assertion) return null;
      const converted = assertionToFact(payload.assertion, { scopeUri: this.scopeUri, generation: this.lastHealth?.generation ?? null });
      return converted.ok ? converted.fact : null;
    }
    const supersededBy = [assertion?.superseded_by ?? []].flat().filter(Boolean);
    if (!supersededBy.length) return null;
    const payload = await this.assertionById(String(supersededBy[0]), { timeoutMs, signal });
    return payload?.assertion ? assertionToFact(payload.assertion, { scopeUri: this.scopeUri, generation: this.lastHealth?.generation ?? null }) : null;
  }
  toFactsV2(payload, { scopeUri = this.scopeUri, generation = this.lastHealth?.generation ?? null } = {}) {
    const items = Array.isArray(payload?.items) ? payload.items : payload?.assertion ? [payload.assertion] : [];
    // Every KSC v2 response carries the generation and snapshot status that produced
    // it. A warm health cache must never relabel facts from a newer generation as
    // fresh: that would let pre-step revalidation compare the wrong versions.
    const responseGeneration = String(payload?.registry_generation ?? "").trim() || null;
    if (responseGeneration && generation && responseGeneration !== generation) {
      throw new RetrievalError("fact api response generation changed after health check", {
        code: "fact_api_generation_changed",
        expected: generation,
        actual: responseGeneration
      });
    }
    const boundGeneration = responseGeneration ?? generation;
    if (this.expectedGeneration && boundGeneration && boundGeneration !== this.expectedGeneration) {
      throw new RetrievalError("fact api response generation does not match the pinned generation", {
        code: "fact_api_generation_mismatch",
        expected: this.expectedGeneration,
        actual: boundGeneration
      });
    }
    const responseSnapshot = String(payload?.snapshot_status ?? "").trim() || null;
    if (responseSnapshot && responseSnapshot !== "current") {
      throw new RetrievalError("fact api response is not from a current snapshot", {
        code: "fact_api_not_ready",
        reason: "snapshot_" + responseSnapshot,
        generation: boundGeneration
      });
    }
    const relationRevision = payload?.relation_revision ?? this.lastHealth?.relationRevision ?? null;
    const semanticCheckpoint = payload?.semantic_checkpoint ?? this.lastHealth?.semanticCheckpoint ?? null;
    const corpusCompleteness = payload?.corpus_completeness ?? this.lastHealth?.corpusCompleteness ?? null;
    const facts = [];
    const refused = [];
    const seen = new Set();
    for (const item of items) {
      const converted = assertionToFact(item, { scopeUri, generation: boundGeneration, relationRevision, semanticCheckpoint, corpusCompleteness });
      if (!converted.ok) {
        refused.push({ reason: converted.reason, uri: converted.uri ?? item?.source_facts?.[0]?.topic_uri ?? null, assertionId: converted.assertionId ?? item?.assertion_id ?? null });
        continue;
      }
      const key = converted.fact.statement + "|" + (converted.fact.factUid ?? converted.fact.id);
      if (seen.has(key)) continue;
      seen.add(key);
      facts.push(converted.fact);
    }
    return { facts, refused, total: Number(payload?.total ?? items.length), truncated: Boolean(payload?.truncated), sourceStatus: payload?.snapshot_status ?? null, apiVersion: FACT_API_V2_VERSION };
  }
  toFacts(payload, { scopeUri = this.scopeUri, generation = this.lastHealth?.generation ?? null } = {}) {
    const items = Array.isArray(payload?.items) ? payload.items : payload?.fact ? [payload.fact] : [];
    const facts = [];
    const refused = [];
    for (const item of items) {
      const converted = factFromApiRecord(item, { scopeUri, allowStale: this.allowStale, requireFresh: this.requireFresh, generation });
      if (converted.ok) facts.push(converted.fact);
      else refused.push({ reason: converted.reason, uri: converted.uri ?? item?.topic_uri ?? null, nativeId: converted.nativeId ?? item?.local_fact_id ?? null, sourceStatus: converted.sourceStatus ?? item?.source_status ?? null });
    }
    return { facts, refused, total: Number(payload?.total ?? facts.length), truncated: Boolean(payload?.truncated), sourceStatus: payload?.source_status ?? null };
  }
}
