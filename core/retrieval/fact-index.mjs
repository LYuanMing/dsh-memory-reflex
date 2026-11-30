import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { classifyAssertion } from "../facts/assertion.mjs";
import { extractEntities, inferGapKinds } from "../facts/parser.mjs";
import { FactRegistry } from "../facts/registry.mjs";
import { normalizeStatement, sha256 } from "../util/hash.mjs";
import { normalizeSpace } from "../util/text.mjs";
import { cosine, BgeEmbeddingClient } from "./embedding.mjs";

const ASCII = /[a-z0-9][a-z0-9_.@/-]*/gi;
const CJK = /[\u4e00-\u9fff]+/g;

/** Technical text tokenizer: identifiers stay whole, CJK becomes bigrams. */
export function tokenize(text) {
  const s = String(text ?? "").normalize("NFKC").toLowerCase();
  const out = [];
  for (const m of s.matchAll(ASCII)) {
    const t = m[0];
    out.push(t);
    for (const part of t.split(/[_.\/@-]+/)) if (part && part !== t) out.push(part);
    const camel = t.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase().split(/\s+/).filter(Boolean);
    for (const c of camel) if (c !== t) out.push(c);
  }
  for (const m of s.matchAll(CJK)) {
    const run = m[0];
    if (run.length === 1) out.push(run);
    for (let i = 0; i + 1 < run.length; i++) out.push(run.slice(i, i + 2));
  }
  return out.filter(Boolean);
}

export class BM25Index {
  constructor({ k1 = 1.2, b = 0.75 } = {}) {
    this.k1 = k1;
    this.b = b;
    this.docs = new Map();
    this.postings = new Map();
    this.df = new Map();
    this.lengths = new Map();
    this.totalLength = 0;
  }
  get size() { return this.docs.size; }
  add(id, text) {
    this.remove(id);
    const terms = tokenize(text);
    const tf = new Map();
    for (const t of terms) tf.set(t, (tf.get(t) ?? 0) + 1);
    this.docs.set(id, tf);
    this.lengths.set(id, terms.length);
    this.totalLength += terms.length;
    for (const [t, n] of tf) {
      let p = this.postings.get(t);
      if (!p) { p = new Map(); this.postings.set(t, p); }
      p.set(id, n);
      this.df.set(t, (this.df.get(t) ?? 0) + 1);
    }
  }
  remove(id) {
    const tf = this.docs.get(id);
    if (!tf) return false;
    for (const t of tf.keys()) {
      const p = this.postings.get(t);
      if (p) {
        p.delete(id);
        if (!p.size) this.postings.delete(t);
      }
      const d = (this.df.get(t) ?? 0) - 1;
      if (d <= 0) this.df.delete(t); else this.df.set(t, d);
    }
    this.totalLength -= this.lengths.get(id) ?? 0;
    this.lengths.delete(id);
    this.docs.delete(id);
    return true;
  }
  score(query) {
    const terms = tokenize(query);
    const N = this.docs.size;
    const avg = N ? this.totalLength / N : 0;
    const scores = new Map();
    if (!N || !avg) return scores;
    for (const q of terms) {
      const p = this.postings.get(q);
      if (!p) continue;
      const df = this.df.get(q) ?? 0;
      const idf = Math.log(1 + (N - df + 0.5) / (df + 0.5));
      for (const [id, f] of p) {
        const dl = this.lengths.get(id) ?? 0;
        const denom = f + this.k1 * (1 - this.b + this.b * dl / avg);
        scores.set(id, (scores.get(id) ?? 0) + idf * (f * (this.k1 + 1)) / denom);
      }
    }
    return scores;
  }
  search(query, limit = 10) {
    return [...this.score(query).entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, limit)
      .map(([id, score], i) => ({ id, score, rank: i + 1 }));
  }
  stats() {
    return { documents: this.docs.size, terms: this.postings.size, postings: [...this.postings.values()].reduce((n, p) => n + p.size, 0) };
  }
}

function rrfFuse(lists, k = 60) {
  const fused = new Map();
  for (const list of lists) {
    for (const row of list) {
      const e = fused.get(row.id) ?? { id: row.id, score: 0, components: {} };
      e.score += 1 / (k + row.rank);
      if (row.branch) e.components[row.branch] = { rank: row.rank, score: row.score };
      fused.set(row.id, e);
    }
  }
  return [...fused.values()].sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
}

export class FactIndex {
  constructor({ scopeUri, registry = null, embedder = null, k1 = 1.2, b = 0.75, rrfK = 60, now = () => Date.now() } = {}) {
    if (!scopeUri) throw new Error("FactIndex requires scopeUri");
    this.scopeUri = scopeUri;
    this.registry = registry ?? new FactRegistry({ scopeUri, now });
    this.embedder = embedder;
    this.bm25 = new BM25Index({ k1, b });
    this.vectors = new Map();
    this.rrfK = rrfK;
    this.now = now;
    this.lastBuild = null;
    this.denseError = null;
  }

  get size() { return this.registry.size; }

  upsert(facts) {
    const result = { inserted: 0, updated: 0, revisionOnly: 0, unchanged: 0, rejected: 0, changedIds: [] };
    for (const fact of facts ?? []) {
      const before = this.registry.get(fact.id);
      const r = this.registry.upsert(fact);
      if (!r.ok) { result.rejected++; continue; }
      if (r.status === "inserted") result.inserted++;
      else if (r.status === "updated") result.updated++;
      else if (r.status === "revision_only") result.revisionOnly++;
      else result.unchanged++;
      if (r.status !== "unchanged") {
        const current = this.registry.get(fact.id);
        this.bm25.add(current.id, current.statement);
        if (before && before.statement !== current.statement) this.vectors.delete(current.id);
        result.changedIds.push(current.id);
      }
    }
    this.lastBuild = this.now();
    return result;
  }

  /** Full sync: delete facts that disappeared from the authoritative snapshot. */
  sync(facts) {
    const incoming = new Set((facts ?? []).map((f) => f.id));
    const removed = [];
    for (const fact of this.registry.all()) {
      if (!incoming.has(fact.id)) { this.registry.remove(fact.id); this.bm25.remove(fact.id); this.vectors.delete(fact.id); removed.push(fact.id); }
    }
    const result = this.upsert(facts);
    return { ...result, removed };
  }

  async ensureVectors({ force = false } = {}) {
    if (!this.embedder) { this.denseError = "no_embedder"; return { ok: false, reason: "no_embedder", embedded: 0 }; }
    const missing = this.registry.all().filter((f) => force || !this.vectors.get(f.id) || this.vectors.get(f.id).revision !== f.revision);
    if (!missing.length) return { ok: true, embedded: 0 };
    const started = Date.now();
    try {
      const vectors = await this.embedder.embed(missing.map((f) => f.statement));
      for (let i = 0; i < missing.length; i++) this.vectors.set(missing[i].id, { revision: missing[i].revision, vector: vectors[i] });
      this.denseError = null;
      return { ok: true, embedded: missing.length, durationMs: Date.now() - started };
    } catch (error) {
      this.denseError = String(error?.message ?? error);
      return { ok: false, reason: "embedding_failed", error: this.denseError, embedded: 0, durationMs: Date.now() - started };
    }
  }

  async search({ query, mode = "hybrid", limit = 10, queryVector = null, useEmbedding = true } = {}) {
    const started = Date.now();
    const q = String(query ?? "");
    const bm25Rows = this.bm25.search(q, Math.max(limit, this.registry.size));
    let denseRows = [];
    let denseUnavailable = null;
    if (mode === "dense" || mode === "hybrid") {
      let qv = queryVector;
      if (!qv && useEmbedding && this.embedder) {
        try { qv = await this.embedder.embedOne(q); } catch (error) { denseUnavailable = String(error?.message ?? error); }
      }
      if (qv) {
        const scored = [];
        for (const fact of this.registry.all()) {
          const entry = this.vectors.get(fact.id);
          if (!entry || entry.revision !== fact.revision) continue;
          scored.push({ id: fact.id, score: cosine(qv, entry.vector) });
        }
        scored.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
        denseRows = scored.map((r, i) => ({ ...r, rank: i + 1, branch: "dense" }));
      } else if (!denseUnavailable) denseUnavailable = this.denseError ?? "no_dense_vectors";
    }
    const sparseRows = bm25Rows.map((r) => ({ ...r, branch: "bm25" }));
    let rows;
    if (mode === "dense") rows = denseRows;
    else if (mode === "bm25") rows = sparseRows;
    else if (mode === "hybrid") {
      if (denseRows.length && sparseRows.length) rows = rrfFuse([denseRows, sparseRows], this.rrfK).map((r) => ({ ...r, branch: "hybrid" }));
      else if (denseRows.length) rows = denseRows.map((r) => ({ ...r, branch: "dense_only" }));
      else rows = sparseRows.map((r) => ({ ...r, branch: "bm25_only" }));
    } else throw new Error("unknown fact-index mode: " + mode);
    const facts = rows.slice(0, limit).map((row) => this.registry.get(row.id)).filter(Boolean);
    return {
      ok: facts.length > 0,
      mode,
      facts,
      rows: rows.slice(0, limit),
      counts: { dense: denseRows.length, bm25: sparseRows.length, returned: facts.length, indexed: this.registry.size },
      denseUnavailable,
      durationMs: Date.now() - started
    };
  }

  /** Raw read-back against the authoritative source. */
  async verify(fact, { read } = {}) {
    if (!fact?.sourceUri || fact.sourceUri.startsWith("tool://")) return { ok: false, reason: "not_readable", factId: fact?.id };
    if (typeof read !== "function") return { ok: false, reason: "no_reader", factId: fact.id };
    let payload;
    try { payload = await read(fact.sourceUri); } catch (error) { return { ok: false, reason: "read_failed", error: String(error?.message ?? error), factId: fact.id }; }
    const text = typeof payload === "string" ? payload : (payload?.text ?? payload?.content ?? payload?.result ?? "");
    const docRevision = payload?.docRevision ?? payload?.revision ?? null;
    const normalizedDoc = normalizeStatement(text);
    const normalizedStatement = normalizeStatement(fact.statement);
    const statementFound = normalizedStatement.length > 0 && normalizedDoc.includes(normalizedStatement);
    const nativeFound = Boolean(fact.nativeId && new RegExp("(^|\\n)\\s*[-*]\\s*" + fact.nativeId + "\\s*[\\[【]").test(text));
    if (!statementFound && !nativeFound) return { ok: false, reason: "statement_not_found", factId: fact.id, docRevision };
    if (docRevision && fact.docRevision && String(docRevision) !== String(fact.docRevision)) {
      return { ok: false, reason: "doc_revision_changed", factId: fact.id, docRevision, indexedRevision: fact.docRevision, statementFound };
    }
    return { ok: true, reason: null, factId: fact.id, docRevision, statementFound, nativeFound };
  }

  save(path) {
    mkdirSync(dirname(path), { recursive: true });
    const payload = {
      version: 1,
      scopeUri: this.scopeUri,
      updatedAt: this.now(),
      facts: this.registry.all(),
      vectors: [...this.vectors.entries()].map(([id, v]) => [id, v.revision, v.vector])
    };
    const tmp = path + ".tmp";
    writeFileSync(tmp, JSON.stringify(payload), "utf8");
    renameSync(tmp, path);
    return { path, bytes: statSync(path).size, facts: payload.facts.length, vectors: payload.vectors.length };
  }

  load(path) {
    const payload = JSON.parse(readFileSync(path, "utf8"));
    if (payload.scopeUri !== this.scopeUri) throw new Error("fact index scope mismatch");
    this.registry.facts.clear();
    this.registry.bySource.clear();
    this.bm25 = new BM25Index({ k1: this.bm25.k1, b: this.bm25.b });
    this.vectors.clear();
    for (const fact of payload.facts ?? []) {
      // A persisted index may predate the current parser. Re-derive the
      // entity projection on load so parser fixes apply without forcing a
      // full embedding rebuild; the statement and revision stay untouched.
      const entities = extractEntities(fact.statement);
      const assertionType = classifyAssertion(fact.statement, { sourceKind: fact.sourceKind ?? null, tags: fact.tags ?? [] });
      // The persisted index may also predate a gap-inference fix. answersGap is
      // always machine-inferred from the statement and tags, so re-derive it on
      // load instead of rebuilding vectors for the whole corpus.
      const answersGap = inferGapKinds(fact.statement, fact.tags ?? []);
      const next = { ...fact, entities: entities.length ? entities : fact.entities, assertionType, answersGap, answersGapSource: "inferred" };
      const r = this.registry.upsert(next);
      if (r.ok) this.bm25.add(next.id, next.statement);
    }
    for (const [id, revision, vector] of payload.vectors ?? []) this.vectors.set(id, { revision, vector });
    return { facts: this.registry.size, vectors: this.vectors.size, updatedAt: payload.updatedAt ?? null };
  }

  stats() {
    const facts = this.registry.all();
    const statementBytes = facts.reduce((n, f) => n + Buffer.byteLength(f.statement ?? "", "utf8"), 0);
    const vectorBytes = [...this.vectors.values()].reduce((n, v) => n + (v.vector?.length ?? 0) * 8, 0);
    return {
      scopeUri: this.scopeUri,
      facts: facts.length,
      sources: new Set(facts.map((f) => f.sourceUri)).size,
      vectors: this.vectors.size,
      vectorBytes,
      statementBytes,
      denseError: this.denseError,
      bm25: this.bm25.stats(),
      fingerprint: sha256(facts.map((f) => f.id + ":" + f.revision).sort().join("|"))
    };
  }
}

export function makeFactIndexFromConfig(config, { embedder = null, registry = null } = {}) {
  const fi = config.retrieval?.factIndex ?? {};
  const emb = fi.embedding ?? {};
  return new FactIndex({
    scopeUri: config.scope.scopeUri,
    registry,
    embedder: embedder ?? (fi.enabled ? new BgeEmbeddingClient(emb) : null),
    k1: fi.bm25?.k1 ?? 1.2,
    b: fi.bm25?.b ?? 0.75,
    rrfK: fi.rrfK ?? 60
  });
}
