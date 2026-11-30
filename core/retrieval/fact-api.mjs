import { factIdentity } from "../facts/identity.mjs";
import { classifyAssertion } from "../facts/assertion.mjs";
import { inferGapKinds, extractEntities } from "../facts/parser.mjs";
import { detectCondition, detectException, detectHedge, detectNegation } from "../util/text.mjs";
import { isWithinScope, normalizeUri } from "../security/scope.mjs";
import { sha1 } from "../util/hash.mjs";
import { RetrievalError } from "../errors.mjs";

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
    lifecycleStatus: record.lifecycle_status ?? record.status ?? "current",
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

export class FactApiClient {
  constructor({
    baseUrl = "http://127.0.0.1:1940", apiKey = "", apiKeyEnv = "FACT_API_KEY",
    timeoutMs = 1200, scopeUri, allowStale = false, requireFresh = true,
    fetchImpl = globalThis.fetch, maxFacts = 40,
    expectedGeneration = null, requireValidated = true, requireReadOnly = true,
    healthTtlMs = 60_000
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
  async health() { return this.request("/v1/health"); }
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
    const generation = String(registry.generated_at ?? "").trim() || null;
    const validated = registry.validated === true;
    const readOnly = registry.read_only === true || payload?.read_only === true;
    if (this.requireValidated && !validated) {
      throw new RetrievalError("fact api registry is not validated", { code: "fact_api_not_ready", reason: "not_validated", generation });
    }
    if (this.requireReadOnly && !readOnly) {
      throw new RetrievalError("fact api is not read-only", { code: "fact_api_not_ready", reason: "not_read_only", generation });
    }
    if (this.expectedGeneration && generation !== this.expectedGeneration) {
      throw new RetrievalError("fact api registry generation mismatch", {
        code: "fact_api_generation_mismatch",
        expected: this.expectedGeneration,
        actual: generation
      });
    }
    this.lastHealth = {
      apiVersion: payload?.api_version ?? null,
      generation,
      validated,
      readOnly,
      facts: Number(registry?.counts?.facts ?? payload?.counts?.facts ?? 0),
      topics: Number(registry?.counts?.topics ?? payload?.counts?.topics ?? 0),
      checkedAt: new Date(now).toISOString()
    };
    this.healthCheckedAt = now;
    return this.lastHealth;
  }
  async searchFacts({ query, limit = this.maxFacts, includeStale = this.allowStale, timeoutMs, signal, scopeUri = this.scopeUri } = {}) {
    const q = String(query ?? "").trim();
    if (!q) return { facts: [], refused: [], total: 0, query: null };
    if (!scopeUri) throw new RetrievalError("fact api scope is not configured");
    await this.ensureReady({ timeoutMs, signal });
    const generation = this.lastHealth?.generation ?? null;
    const payload = await this.request("/v1/facts", {
      query: {
        q, limit, include_stale: includeStale ? "true" : "false", status: "current",
        topic_prefix: scopeUri
      },
      timeoutMs, signal
    });
    return this.toFacts(payload, { scopeUri, generation });
  }
  async resolve(topicUri, localFactId, { timeoutMs, signal } = {}) {
    const payload = await this.request("/v1/facts/resolve", { query: { topic_uri: topicUri, local_fact_id: localFactId }, timeoutMs, signal });
    return this.toFacts(payload);
  }
  async getFact(uid, { timeoutMs, signal } = {}) {
    const payload = await this.request("/v1/facts/" + encodeURIComponent(uid), { timeoutMs, signal });
    return this.toFacts(payload);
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
