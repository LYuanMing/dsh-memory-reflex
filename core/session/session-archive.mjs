import { readdir, readFile, stat } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { createHash } from "node:crypto";
import { candidateFactKey } from "../facts/identity.mjs";
import { parseTopicsDocument } from "../facts/parser.mjs";
import { normalizeSpace, bigramContainment } from "../util/text.mjs";

const SESSION_ID = /^[A-Za-z0-9._-]{1,160}$/;
const TOPIC_URI = /viking:\/\/[^\s"'<>)]*?\/memories\/topics\/[^\s"'<>)]+/g;
const DEFAULT_META_FILES = [".meta.json", ".overview.md", ".abstract.md"];
const RECALL_LOG = ".recall_log.json";
const RECALL_LOG_MAX_BYTES = 65536;
const RECALL_URI_LIMIT = 256;

function sha(value) {
  return createHash("sha256").update(String(value ?? "")).digest("hex");
}

function within(root, candidate) {
  const r = resolve(root);
  const c = resolve(candidate);
  return c === r || c.startsWith(r + sep);
}

function textOfOverview(text) {
  const body = String(text ?? "").replace(/^---[\s\S]*?---\s*/, "");
  return normalizeSpace(body).slice(0, 1200);
}

function topicUrisFromText(raw, max = 32) {
  const out = [];
  const re = /"uri"\s*:\s*"([^"]+)"/g;
  let match;
  while ((match = re.exec(String(raw ?? ""))) && out.length < max) {
    const uri = match[1];
    if (uri.includes("/memories/topics/") && !out.includes(uri)) out.push(uri);
  }
  return out;
}

function uniqueStrings(values, max = 64) {
  const seen = new Set();
  const out = [];
  for (const value of values ?? []) {
    const item = normalizeSpace(value);
    if (!item || seen.has(item)) continue;
    seen.add(item);
    out.push(item);
    if (out.length >= max) break;
  }
  return out;
}

/**
 * Read-only historical-session association.
 *
 * The adapter deliberately reads only bounded session metadata / overview and
 * memory_diff.json topic operations. It never turns raw historical user or
 * assistant text into a fact, never inherits historical instructions, and never
 * fabricates a sessionId or topic URI. Facts must come from an explicit
 * read-only provider (Fact API or a frozen topic fixture).
 */
export class SessionArchiveAdapter {
  constructor({
    root,
    user = null,
    scopeUri = "",
    factProvider = null,
    topicRoot = null,
    maxSessions = 64,
    topSessions = 4,
    maxArchivesPerSession = 3,
    maxBytes = 65536,
    maxCandidates = 16,
    minScore = 0.12,
    cacheTtlMs = 30000
  } = {}) {
    if (!root) throw new Error("SessionArchiveAdapter requires root");
    this.root = resolve(root);
    this.user = user || null;
    this.scopeUri = scopeUri || "";
    this.factProvider = factProvider;
    this.topicRoot = topicRoot ? resolve(topicRoot) : null;
    this.maxSessions = Math.max(1, Number(maxSessions) || 64);
    this.topSessions = Math.max(1, Number(topSessions) || 4);
    this.maxArchivesPerSession = Math.max(1, Number(maxArchivesPerSession) || 3);
    this.maxBytes = Math.max(4096, Number(maxBytes) || 65536);
    this.maxCandidates = Math.max(1, Number(maxCandidates) || 16);
    this.minScore = Number(minScore) || 0.12;
    this.cacheTtlMs = Math.max(0, Number(cacheTtlMs) || 0);
    this.cache = new Map();
    this.lastSearch = null;
  }

  _cacheValid(row) {
    return row && Date.now() - row.at <= this.cacheTtlMs;
  }

  async _readBounded(file, max = this.maxBytes) {
    const s = await stat(file);
    if (!s.isFile()) return null;
    const handle = await readFile(file);
    return handle.subarray(0, Math.min(handle.length, max)).toString("utf8");
  }

  async _sessionMeta(dir) {
    const meta = {};
    for (const name of DEFAULT_META_FILES) {
      const file = join(dir, name);
      if (!existsSync(file)) continue;
      try {
        const raw = await this._readBounded(file, 8192);
        if (name === ".meta.json") {
          try { Object.assign(meta, JSON.parse(raw)); } catch { /* malformed metadata is unresolved, not guessed */ }
        } else {
          meta[name.slice(1)] = raw;
        }
      } catch { /* a missing/unreadable file is an explicit limitation */ }
    }
    // The recall log is bounded discovery metadata, not conversation content.
    // It often carries the only project/topic anchors available for a session
    // whose messages were compacted into archives.
    const recallFile = join(dir, RECALL_LOG);
    if (existsSync(recallFile)) {
      try {
        const raw = await this._readBounded(recallFile, RECALL_LOG_MAX_BYTES);
        const parsed = JSON.parse(raw);
        const uris = [];
        for (const uri of Object.keys(parsed?.entries ?? {})) {
          if (typeof uri !== "string" || uri.length < 8 || uri.length > 1024) continue;
          uris.push(uri);
          if (uris.length >= RECALL_URI_LIMIT) break;
        }
        meta.recallUris = uniqueStrings(uris, RECALL_URI_LIMIT);
        meta.recallLogTruncated = raw.length >= RECALL_LOG_MAX_BYTES;
      } catch {
        meta.recallUris = [];
        meta.recallLogInvalid = true;
      }
    }
    return meta;
  }

  async _scanSessions() {
    const dirs = [];
    let names = [];
    try { names = await readdir(this.root, { withFileTypes: true }); }
    catch { return dirs; }
    for (const dirent of names) {
      if (!dirent.isDirectory() || !SESSION_ID.test(dirent.name)) continue;
      const dir = join(this.root, dirent.name);
      if (!within(this.root, dir)) continue;
      try {
        const meta = await this._sessionMeta(dir);
        const sessionId = String(meta.session_id ?? dirent.name);
        if (sessionId !== dirent.name) continue;
        if (this.user && meta.created_by_user_id !== this.user) continue;
        const overview = textOfOverview(meta["overview.md"] ?? meta["abstract.md"] ?? "");
        const updated = Date.parse(meta.updated_at ?? meta.last_commit_at ?? "");
        dirs.push({
          sessionId,
          dir,
          meta,
          overview,
          recallUris: Array.isArray(meta.recallUris) ? meta.recallUris : [],
          updatedAt: Number.isFinite(updated) ? updated : 0,
          title: normalizeSpace(meta.title ?? meta.name ?? "").slice(0, 160) || null
        });
      } catch { /* unreadable session metadata remains unresolved */ }
    }
    return dirs
      .sort((a, b) => b.updatedAt - a.updatedAt || a.sessionId.localeCompare(b.sessionId))
      .slice(0, this.maxSessions);
  }

  async _topicAnchors(row) {
    const history = join(row.dir, "history");
    let entries = [];
    try { entries = await readdir(history, { withFileTypes: true }); } catch { return []; }
    const ordered = entries.filter((e) => e.isDirectory()).sort((a, b) => b.name.localeCompare(a.name, "en", { numeric: true }));
    const uris = [];
    for (const entry of ordered.slice(0, 2)) {
      const file = join(history, entry.name, "memory_diff.json");
      if (!existsSync(file)) continue;
      try {
        const raw = await this._readBounded(file, this.maxBytes);
        uris.push(...topicUrisFromText(raw, 24));
      } catch { /* discovery remains partial */ }
    }
    return uniqueStrings(uris, 24);
  }

  _scoreSession(row, query, entities, anchors = []) {
    const hay = normalizeSpace([row.title ?? "", row.overview, row.meta.project ?? "", row.meta.created_by_user_id ?? ""].join(" "));
    const recall = [...(row.recallUris ?? []), ...(anchors ?? [])].map((uri) => {
      let tail = String(uri);
      const scheme = tail.indexOf("://");
      if (scheme >= 0) tail = tail.slice(scheme + 3);
      const segments = tail.split("/");
      if (segments[0] === "user") segments.splice(0, 2);
      else segments.shift();
      tail = segments.join(" ").split("/").join(" ").split("_").join(" ")
        .split(".").join(" ").split("%").join(" ").split("+").join(" ");
      try { return decodeURIComponent(tail); } catch { return tail; }
    }).join(" ");
    const combined = normalizeSpace(hay + " " + recall);
    if (!combined) return 0;
    const lexical = Math.max(bigramContainment(hay, query), bigramContainment(recall, query));
    const lowered = combined.toLowerCase();
    let entityHits = 0;
    for (const entity of entities) if (entity && lowered.includes(String(entity).toLowerCase())) entityHits++;
    const project = normalizeSpace(row.meta.project ?? "");
    const projectHit = project && query.toLowerCase().includes(project.toLowerCase()) ? 0.1 : 0;
    // A topic URI that names the queried object is a stronger discovery anchor
    // than generic path text. This only affects session discovery; it never
    // qualifies a fact or bypasses the selection/lifecycle gates.
    const anchorText = (anchors ?? []).join(" ").toLowerCase();
    const anchorEntityHit = entities.some((entity) => entity && anchorText.includes(String(entity).toLowerCase()));
    const anchorBonus = anchors.length ? 0.04 + (anchorEntityHit ? 0.12 : 0) : 0;
    return Math.min(1, lexical * 0.7 + Math.min(0.45, entityHits * 0.15) + projectHit + anchorBonus);
  }

  async _memoryDiffs(row) {
    const history = join(row.dir, "history");
    let entries = [];
    try { entries = await readdir(history, { withFileTypes: true }); } catch { return { archives: [], topics: [], limitations: ["history_unavailable"] }; }
    const archives = [];
    const topics = [];
    const limitations = [];
    const ordered = entries.filter((e) => e.isDirectory()).sort((a, b) => b.name.localeCompare(a.name, "en", { numeric: true }));
    for (const entry of ordered.slice(0, this.maxArchivesPerSession)) {
      const diffFile = join(history, entry.name, "memory_diff.json");
      if (!existsSync(diffFile)) { limitations.push("memory_diff_missing:" + entry.name); continue; }
      try {
        const raw = await this._readBounded(diffFile, this.maxBytes);
        let diff = null;
        try { diff = JSON.parse(raw); } catch { diff = null; }
        const archiveUri = diff?.archive_uri ?? null;
        const topicUris = topicUrisFromText(raw, 32);
        if (!diff) limitations.push("memory_diff_truncated_discovery_only:" + entry.name);
        for (const uri of topicUris) topics.push({ uri, archiveUri, kind: entry.name });
        archives.push({ archiveId: entry.name, archiveUri, diffFile: relativeTo(row.dir, diffFile), topicCount: topicUris.length, operationCount: diff ? ["adds", "updates", "deletes"].reduce((n, k) => n + (diff.operations?.[k]?.length ?? 0), 0) : null });
      } catch (error) {
        limitations.push("memory_diff_invalid:" + entry.name + ":" + String(error?.message ?? error).slice(0, 80));
      }
    }
    return { archives, topics, limitations };
  }

  async _factsForTopic(uri) {
    if (this.factProvider?.factsForTopic) {
      const facts = await this.factProvider.factsForTopic(uri);
      return Array.isArray(facts) ? facts : [];
    }
    if (this.topicRoot) {
      const prefix = "viking://user/" + (this.user ?? "admin") + "/memories/topics/";
      if (!uri.startsWith(prefix)) throw new Error("topic_uri_outside_user_root");
      const rel = uri.slice(prefix.length);
      const file = join(this.topicRoot, rel);
      if (!within(this.topicRoot, file)) throw new Error("topic_path_escape");
      const text = await readFile(file, "utf8");
      const doc = parseTopicsDocument(text, {
        uri,
        docRevision: "sha256:" + sha(text),
        scopeUri: this.scopeUri || uri,
        extractionVersion: "reflex2-p6"
      });
      return (doc.facts ?? []).map((fact) => ({ ...fact, topicUri: uri, sourceUri: uri }));
    }
    throw new Error("topic_fact_provider_unavailable");
  }

  async search({ taskText = "", entities = [], project = "", limit = null, taskGeneration = 0 } = {}) {
    const taskQuery = normalizeSpace([taskText, ...(entities ?? [])].filter(Boolean).join(" "));
    const query = normalizeSpace([taskQuery, project].filter(Boolean).join(" "));
    const entityList = uniqueStrings(entities, 24);
    const cacheKey = sha([query, entityList.join("|"), project, limit ?? "", taskGeneration].join("\u0000"));
    const cached = this.cache.get(cacheKey);
    if (this._cacheValid(cached)) {
      this.cache.delete(cacheKey);
      this.cache.set(cacheKey, cached);
      this.lastSearch = cached.result;
      return { ...cached.result, cached: true };
    }
    const sessions = await this._scanSessions();
    const prelim = sessions
      .map((row) => ({ row, score: this._scoreSession(row, taskQuery, entityList) }))
      .sort((a, b) => b.score - a.score || a.row.sessionId.localeCompare(b.row.sessionId));
    const scoredRows = [];
    for (const item of prelim) {
      let score = item.score;
      let anchors = [];
      // Metadata and recall logs are preferred. A bounded anchor read from at
      // most two memory_diff indexes improves discovery when metadata has no
      // project/title, but this is never a full archive or message scan.
      if (score < 0.45) {
        anchors = await this._topicAnchors(item.row);
        score = this._scoreSession(item.row, taskQuery, entityList, anchors);
      }
      if (score >= this.minScore) scoredRows.push({ row: { ...item.row, discoveryAnchors: anchors }, score });
    }
    const scored = scoredRows
      .sort((a, b) => b.score - a.score || a.row.sessionId.localeCompare(b.row.sessionId))
      .slice(0, Math.min(this.topSessions, limit ?? this.topSessions));
    const factsByKey = new Map();
    const factsCache = new Map();
    const selected = [];
    const unresolved = [];
    const limitations = [];
    for (const item of scored) {
      const diffs = await this._memoryDiffs(item.row);
      limitations.push(...diffs.limitations.map((value) => item.row.sessionId + ":" + value));
      const topicRows = [];
      const seenTopics = new Set();
      for (const topic of diffs.topics.slice(0, 12)) {
        if (seenTopics.has(topic.uri)) continue;
        seenTopics.add(topic.uri);
        let facts = [];
        try {
          if (factsCache.has(topic.uri)) facts = factsCache.get(topic.uri);
          else {
            facts = await this._factsForTopic(topic.uri);
            factsCache.set(topic.uri, facts);
          }
        }
        catch (error) {
          unresolved.push({ sessionId: item.row.sessionId, topicUri: topic.uri, archiveUri: topic.archiveUri, reason: String(error?.message ?? error).slice(0, 160) });
          continue;
        }
        topicRows.push({ topicUri: topic.uri, archiveUri: topic.archiveUri, facts: facts.length });
        for (const fact of facts) {
          if (!fact?.statement) continue;
          const key = candidateFactKey(fact);
          if (!key) continue;
          const lexical = bigramContainment(taskQuery, fact.statement);
          const relevance = Math.max(0, Math.min(1, lexical * 0.8 + item.score * 0.2));
          const source = {
            sessionId: item.row.sessionId,
            archiveUri: topic.archiveUri,
            topicUri: topic.uri,
            score: Number(item.score.toFixed(4)),
            relevance: Number(relevance.toFixed(4)),
            anchor: "sha256:" + sha([item.row.sessionId, topic.archiveUri ?? "", topic.uri, fact.statement].join("|")),
            at: item.row.meta.last_commit_at ?? item.row.meta.updated_at ?? null
          };
          const existing = factsByKey.get(key);
          if (existing) {
            if (!existing.historicalSources.some((s) => s.sessionId === source.sessionId && s.topicUri === source.topicUri && s.archiveUri === source.archiveUri)) {
              existing.historicalSources.push(source);
            }
            existing.score = Math.max(existing.score, relevance);
          } else {
            const originalSourceUri = fact.sourceUri ?? null;
            factsByKey.set(key, {
              // Association supplies discovery provenance. It must not be
              // mistaken for the fact's original evidence source: the fact may
              // have no sourceUri of its own, in which case the topic URI is a
              // topic-level fallback only.
              fact: { ...fact, topicUri: fact.topicUri ?? topic.uri, sourceUri: fact.sourceUri ?? topic.uri },
              associationIsOriginalEvidence: false,
              factEvidence: {
                nativeId: fact.nativeId ?? null,
                factUid: fact.factUid ?? null,
                sourceUri: originalSourceUri,
                topicUri: fact.topicUri ?? null,
                evidenceLevel: fact.evidenceLevel ?? null,
                evidenceStatus: fact.evidenceStatus ?? fact.evidenceLevel ?? null,
                docRevision: fact.docRevision ?? null,
                statementHash: sha(fact.statement),
                originalSourceAvailable: Boolean(originalSourceUri)
              },
              historicalSources: [source],
              score: relevance,
              sessionScore: item.score,
              origin: "historical_session",
              taskGeneration
            });
          }
        }
      }
      selected.push({
        sessionId: item.row.sessionId,
        score: Number(item.score.toFixed(4)),
        title: item.row.title,
        overview: item.row.overview.slice(0, 300),
        updatedAt: item.row.meta.updated_at ?? item.row.meta.last_commit_at ?? null,
        messageCount: Number(item.row.meta.total_message_count ?? item.row.meta.message_count ?? 0),
        commitCount: Number(item.row.meta.commit_count ?? 0),
        archives: diffs.archives.slice(0, this.maxArchivesPerSession),
        topics: topicRows.slice(0, 12),
        source: "session_archive"
      });
    }
    const facts = [...factsByKey.values()]
      .sort((a, b) => b.score - a.score || String(a.fact.id).localeCompare(String(b.fact.id)))
      .slice(0, this.maxCandidates);
    const result = {
      schema: "reflex2.session-association.v1",
      at: new Date().toISOString(),
      taskGeneration,
      queryChars: query.length,
      scannedSessions: sessions.length,
      selectedSessions: selected.length,
      sessions: selected,
      facts,
      provenance: {
        associationIsOriginalEvidence: false,
        associationSourcesAreDiscoveryOnly: true,
        factEvidenceSeparate: true
      },
      unresolved,
      limitations: [...new Set([...limitations, ...(facts.length ? [] : ["no_associated_fact"])])].slice(0, 32)
    };
    this.lastSearch = result;
    this.cache.set(cacheKey, { at: Date.now(), result });
    while (this.cache.size > 32) this.cache.delete(this.cache.keys().next().value);
    return result;
  }
}

function relativeTo(root, file) {
  return resolve(file).slice(resolve(root).length + 1).replace(/\\/g, "/");
}
