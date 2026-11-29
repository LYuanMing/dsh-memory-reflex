import { sha1 } from "../util/hash.mjs";

export function cosine(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length || !a.length) return 0;
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  if (!na || !nb) return 0;
  return dot / Math.sqrt(na * nb);
}

export function normalizeVector(v) {
  const n = Math.sqrt(v.reduce((s, x) => s + x * x, 0));
  return n ? v.map((x) => x / n) : v;
}

/**
 * BGE-M3 embedding adapter. It speaks the local Ollama native API by default
 * (/api/embed) and the OpenAI-compatible /v1/embeddings API when provider is
 * "openai". The cache is keyed by model + text, so identical statements are
 * embedded once across incremental index updates.
 */
export class BgeEmbeddingClient {
  constructor({ provider = "ollama", baseUrl = "http://127.0.0.1:11434", model = "bge-m3-8k", dimension = 1024, timeoutMs = 8000, batchSize = 16, cacheSize = 4096, fetchImpl = globalThis.fetch } = {}) {
    this.provider = provider;
    this.baseUrl = String(baseUrl ?? "").replace(/\/+$/, "");
    this.model = model;
    this.dimension = dimension;
    this.timeoutMs = timeoutMs;
    this.batchSize = Math.max(1, batchSize);
    this.cacheSize = cacheSize;
    this.fetchImpl = fetchImpl;
    this.cache = new Map();
    this.stats = { calls: 0, texts: 0, cacheHits: 0, failures: 0, lastError: null };
  }

  cacheKey(text) { return sha1(this.model + "|" + String(text ?? "")); }

  get(text) {
    const key = this.cacheKey(text);
    const hit = this.cache.get(key);
    if (hit) {
      this.cache.delete(key); this.cache.set(key, hit); this.stats.cacheHits++;
      return hit;
    }
    return null;
  }

  set(text, vector) {
    const key = this.cacheKey(text);
    this.cache.set(key, vector);
    if (this.cache.size > this.cacheSize) this.cache.delete(this.cache.keys().next().value);
  }

  async request(path, body) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error("embedding timeout")), this.timeoutMs);
    try {
      const res = await this.fetchImpl(this.baseUrl + path, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify(body),
        signal: controller.signal
      });
      const text = await res.text();
      if (!res.ok) throw new Error("embedding HTTP " + res.status + ": " + text.slice(0, 160));
      return text ? JSON.parse(text) : null;
    } finally {
      clearTimeout(timer);
    }
  }

  async embedBatch(texts) {
    if (!texts.length) return [];
    if (this.provider === "openai") {
      const payload = await this.request("/embeddings", { model: this.model, input: texts });
      return (payload?.data ?? []).map((d) => d.embedding).filter(Array.isArray);
    }
    const payload = await this.request("/api/embed", { model: this.model, input: texts, truncate: true });
    if (Array.isArray(payload?.embeddings)) return payload.embeddings;
    if (Array.isArray(payload?.embedding)) return [payload.embedding];
    // Older Ollama servers expose only /api/embeddings (one prompt per call).
    const out = [];
    for (const prompt of texts) {
      const one = await this.request("/api/embeddings", { model: this.model, prompt });
      out.push(one?.embedding);
    }
    return out;
  }

  async embed(texts) {
    const list = Array.isArray(texts) ? texts : [texts];
    const vectors = new Array(list.length).fill(null);
    const missing = [];
    for (let i = 0; i < list.length; i++) {
      const cached = this.get(list[i]);
      if (cached) vectors[i] = cached;
      else missing.push(i);
    }
    for (let off = 0; off < missing.length; off += this.batchSize) {
      const batch = missing.slice(off, off + this.batchSize);
      this.stats.calls++;
      try {
        const embeddings = await this.embedBatch(batch.map((i) => String(list[i] ?? "")));
        this.stats.texts += batch.length;
        for (let j = 0; j < batch.length; j++) {
          const vec = embeddings[j];
          if (!Array.isArray(vec) || !vec.length) throw new Error("empty embedding at " + batch[j]);
          if (this.dimension && vec.length !== this.dimension) throw new Error("embedding dimension " + vec.length + " != " + this.dimension);
          vectors[batch[j]] = vec;
          this.set(list[batch[j]], vec);
        }
      } catch (error) {
        this.stats.failures++;
        this.stats.lastError = String(error?.message ?? error);
        throw error;
      }
    }
    return vectors;
  }

  async embedOne(text) {
    const [v] = await this.embed([text]);
    return v;
  }
}
