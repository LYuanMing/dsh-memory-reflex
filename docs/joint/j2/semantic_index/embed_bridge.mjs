import http from "node:http";
import fs from "node:fs";
import crypto from "node:crypto";
import { J2Budget, J2BudgetExceeded } from "../j2-budget.mjs";

const ROOT = "D:/OpenVikingData/dsh-memory-reflex/docs/joint/j2/semantic_index";
const EVIDENCE = "D:/OpenVikingData/dsh-memory-reflex/docs/joint/j2/evidence";
const SETUP_LEDGER = process.env.J2_SETUP_LEDGER || (EVIDENCE + "/J2_SETUP_BUDGET.json");
const ACTIVE_POINTERS = [
  EVIDENCE + "/J2_ACTIVE_RUN.json",
  EVIDENCE + "/J2_T3R1_ACTIVE_RUN.json",
];
const SETUP_RUN = process.env.J2_SETUP_RUN_ID || "setup-recovery-m07420";
const UPSTREAM = process.env.J2_OLLAMA_URL || "http://127.0.0.1:11434";
const MODEL = process.env.J2_EMBED_MODEL || "bge-m3:latest";
const DIM = 1024;
const envInt = (name, fallback) => {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? value : fallback;
};
const SETUP_POLICY = Object.freeze({
  maxCalls: envInt("J2_SETUP_MAX_CALLS", 8),
  maxTokens: envInt("J2_SETUP_MAX_TOKENS", 4000),
  maxWallClockMs: envInt("J2_SETUP_MAX_WALL_MS", 5 * 60 * 1000),
  maxRuns: 1,
  perRunMaxCalls: envInt("J2_SETUP_MAX_CALLS", 8),
  perRunMaxTokens: envInt("J2_SETUP_MAX_TOKENS", 4000),
  perRunMaxWallClockMs: envInt("J2_SETUP_MAX_WALL_MS", 5 * 60 * 1000)
});
const sha = (x) => crypto.createHash("sha256").update(x).digest("hex");
const readJson = (path, fallback) => {
  try { return JSON.parse(fs.readFileSync(path, "utf8")); } catch { return fallback; }
};
const writeJsonAtomic = (path, value) => {
  const tmp = path + ".tmp-" + process.pid;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + "\n");
  fs.renameSync(tmp, path);
};
const appendLedger = (row) => fs.appendFileSync(ROOT + "/runtime_embedding_ledger.jsonl", JSON.stringify(row) + "\n");
const estimates = (list) => Math.max(1, Math.ceil(list.reduce((sum, text) => sum + String(text).length, 0) / 3) + 16);

let modelDigest = null;
let modelProbe = "not_probed";
async function probeModel() {
  try {
    const res = await fetch(UPSTREAM + "/api/tags", { signal: AbortSignal.timeout(5000) });
    if (!res.ok) { modelProbe = "http_" + res.status; return; }
    const body = await res.json();
    const item = (body.models || []).find((m) => m.name === MODEL || m.model === MODEL);
    if (item?.digest) { modelDigest = String(item.digest); modelProbe = "digest_observed"; }
    else modelProbe = "digest_unavailable";
  } catch (error) {
    modelProbe = "probe_failed:" + String(error?.message || error).slice(0, 80);
  }
}

const cache = new Map();
const cacheMeta = new Map();
function loadCache() {
  const legacy = readJson(ROOT + "/vectors.json", { vectors: [] });
  for (const item of legacy.vectors || []) {
    if (typeof item.text !== "string" || !Array.isArray(item.vector) || item.vector.length !== DIM) continue;
    const key = "legacy:" + sha(item.text);
    cache.set(key, item.vector);
    cacheMeta.set(key, { textSha256: sha(item.text), model: MODEL, modelDigest: null, dimension: DIM, source: "precomputed_5_call_setup", identity: "unverified_legacy" });
  }
  const stored = readJson(ROOT + "/vector_cache.json", { entries: [] });
  for (const item of stored.entries || []) {
    if (!item.key || !Array.isArray(item.vector) || item.vector.length !== DIM) continue;
    if (item.modelDigest && modelDigest && item.modelDigest !== modelDigest) continue;
    cache.set(item.key, item.vector);
    cacheMeta.set(item.key, item);
  }
}
function cacheKey(text) {
  return sha([MODEL, modelDigest || "digest-unavailable", DIM, text].join("\u0000"));
}
function lookup(text) {
  const key = cacheKey(text);
  if (cache.has(key)) return { key, vector: cache.get(key), meta: cacheMeta.get(key), hit: true };
  const legacyKey = "legacy:" + sha(text);
  if (cache.has(legacyKey)) return { key: legacyKey, vector: cache.get(legacyKey), meta: cacheMeta.get(legacyKey), hit: true };
  return { key, vector: null, meta: null, hit: false };
}
function put(text, key, vector, source) {
  cache.set(key, vector);
  const meta = { key, textSha256: sha(text), model: MODEL, modelDigest, dimension: vector.length, source, createdAt: new Date().toISOString() };
  cacheMeta.set(key, meta);
  const stored = readJson(ROOT + "/vector_cache.json", { schemaVersion: 1, entries: [] });
  stored.entries = (stored.entries || []).filter((entry) => entry.key !== key);
  stored.entries.push(meta);
  writeJsonAtomic(ROOT + "/vector_cache.json", stored);
}

let activeContext = null;
let activeContextCheckedAt = 0;
function context() {
  const now = Date.now();
  if (activeContext && now - activeContextCheckedAt < 1000) return activeContext;
  activeContextCheckedAt = now;
  for (const pointerPath of ACTIVE_POINTERS) {
    const pointer = readJson(pointerPath, null);
    if (!pointer?.ledgerPath || !pointer?.runId || !fs.existsSync(pointer.ledgerPath)) continue;
    const budget = J2Budget.load(pointer.ledgerPath);
    if (budget.run(pointer.runId)?.status === "running") {
      activeContext = { kind: "task", budget, runId: pointer.runId, pointer };
      return activeContext;
    }
  }
  const setup = J2Budget.load(SETUP_LEDGER, { policy: SETUP_POLICY });
  if (!setup.run(SETUP_RUN)) setup.startRun(SETUP_RUN);
  activeContext = { kind: "setup", budget: setup, runId: SETUP_RUN, pointer: null };
  return activeContext;
}

async function embedRequest(list, requestId) {
  const ctx = context();
  const hits = [];
  const misses = [];
  for (let i = 0; i < list.length; i++) {
    const found = lookup(list[i]);
    if (found.hit) hits.push({ index: i, found });
    else misses.push({ index: i, text: list[i], key: found.key });
  }
  if (hits.length) {
    ctx.budget.recordCacheHit({ id: requestId + ":cache", kind: "embedding_cache", count: hits.length, source: ctx.kind, meta: { runId: ctx.runId } });
    for (const hit of hits) appendLedger({ at: new Date().toISOString(), run: ctx.runId, context: ctx.kind, source: "cache", textSha256: hit.found.meta.textSha256, dimension: DIM, identity: hit.found.meta.identity || "digest_bound" });
  }
  if (!misses.length) return list.map((_, i) => hits.find((hit) => hit.index === i).found.vector);
  if (process.env.J2_EMBED_STRICT === "1") {
    appendLedger({ at: new Date().toISOString(), run: ctx.runId, context: ctx.kind, source: "strict_miss", count: misses.length });
    throw new J2BudgetExceeded("strict_embedding_miss", "strict mode refuses an uncached embedding");
  }
  const estimate = estimates(misses.map((item) => item.text));
  const callId = requestId + ":miss";
  let reservation;
  try {
    reservation = ctx.budget.reserve({
      id: callId,
      runId: ctx.runId,
      kind: "embedding",
      estimatedTokens: estimate,
      source: "embed_bridge",
      meta: { inputs: misses.length, cached: hits.length, model: MODEL, modelDigest }
    });
  } catch (error) {
    appendLedger({ at: new Date().toISOString(), run: ctx.runId, context: ctx.kind, source: "refused_before_request", requestId, error: error?.code || String(error), estimate, inputs: misses.length });
    throw error;
  }
  const started = Date.now();
  const body = JSON.stringify({ model: MODEL, input: misses.map((item) => item.text), truncate: true });
  let res;
  let raw;
  try {
    res = await fetch(UPSTREAM + "/api/embed", { method: "POST", headers: { "content-type": "application/json" }, body, signal: AbortSignal.timeout(60000) });
    raw = await res.text();
    if (!res.ok) throw new Error("upstream embed " + res.status + ": " + raw.slice(0, 200));
    const payload = JSON.parse(raw);
    const vectors = payload.embeddings || (payload.embedding ? [payload.embedding] : []);
    if (!Array.isArray(vectors) || vectors.length !== misses.length) throw new Error("upstream embedding count mismatch");
    const promptTokens = Number(payload.prompt_eval_count);
    const total = Number.isFinite(promptTokens) && promptTokens > 0 ? promptTokens : estimate;
    ctx.budget.record(callId, { status: "ok", tokens: { total, prompt: total, completion: 0 }, latencyMs: Date.now() - started, detail: { inputs: misses.length, exactUsage: Number.isFinite(promptTokens) && promptTokens > 0 } });
    for (let i = 0; i < misses.length; i++) {
      const vec = vectors[i];
      if (!Array.isArray(vec) || vec.length !== DIM) throw new Error("bad vector dimension " + (Array.isArray(vec) ? vec.length : "not-array"));
      put(misses[i].text, misses[i].key, vec, "runtime_ollama");
      appendLedger({ at: new Date().toISOString(), run: ctx.runId, context: ctx.kind, source: "runtime_ollama", textSha256: sha(misses[i].text), dimension: vec.length, vectorSha256: sha(JSON.stringify(vec)), latencyMs: Date.now() - started, promptEvalCount: Number.isFinite(promptTokens) ? promptTokens : null, modelDigest, requestId });
    }
    const out = new Array(list.length);
    for (const hit of hits) out[hit.index] = hit.found.vector;
    for (let i = 0; i < misses.length; i++) out[misses[i].index] = vectors[i];
    return out;
  } catch (error) {
    try {
      ctx.budget.record(callId, { status: "failed", latencyMs: Date.now() - started, detail: { inputs: misses.length, error: String(error?.message || error).slice(0, 200) } });
    } catch { /* reservation may already be settled after a partial response */ }
    appendLedger({ at: new Date().toISOString(), run: ctx.runId, context: ctx.kind, source: "upstream_failed", requestId, inputs: misses.length, error: String(error?.message || error).slice(0, 200) });
    throw error;
  }
}

function send(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { "content-type": "application/json", "content-length": Buffer.byteLength(body) });
  res.end(body);
}

const server = http.createServer((req, res) => {
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", async () => {
    try {
      if (req.method === "GET" && req.url === "/health") {
        const ctx = context();
        return send(res, 200, { ok: true, model: MODEL, modelDigest, modelProbe, context: ctx.kind, runId: ctx.runId, budget: ctx.budget.totals(), cache: cache.size, legacy: [...cacheMeta.values()].filter((m) => m.identity === "unverified_legacy").length });
      }
      if (req.method !== "POST") return send(res, 404, { error: "not_found" });
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
      const input = body.input ?? body.prompt ?? body.texts;
      const list = Array.isArray(input) ? input : [input];
      if (!list.length || list.some((x) => typeof x !== "string" || !x.length)) return send(res, 400, { error: "bad_input" });
      const requestId = "emb-" + Date.now() + "-" + Math.random().toString(36).slice(2, 8);
      const vectors = await embedRequest(list, requestId);
      if (req.url.includes("/api/embed")) return send(res, 200, { embeddings: vectors, model: MODEL, modelDigest });
      if (req.url.includes("/embeddings")) return send(res, 200, { object: "list", model: MODEL, data: vectors.map((v, i) => ({ object: "embedding", index: i, embedding: v })), usage: { prompt_tokens: list.reduce((sum, text) => sum + Math.ceil(text.length / 3), 0), total_tokens: list.reduce((sum, text) => sum + Math.ceil(text.length / 3), 0) } });
      return send(res, 404, { error: "unknown_path" });
    } catch (error) {
      const code = error instanceof J2BudgetExceeded ? 429 : 502;
      return send(res, code, { error: { code: error?.code || "embedding_failed", message: String(error?.message || error).slice(0, 300) } });
    }
  });
});

await probeModel();
loadCache();
const ctx = context();
server.listen(1972, "127.0.0.1", () => {
  console.log("J2_EMBED_BRIDGE_1972", ctx.kind, ctx.runId, "cache", cache.size, "digest", modelDigest || "unavailable", "policy", JSON.stringify(ctx.budget.policy));
});
