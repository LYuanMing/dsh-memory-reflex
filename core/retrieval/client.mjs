import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { RetrievalError } from "../errors.mjs";

const pickText = (payload) => {
  if (typeof payload === "string") return payload;
  const d = payload?.data ?? payload;
  if (typeof d === "string") return d;
  return d?.result ?? d?.abstract ?? d?.content ?? d?.text ?? d?.body ?? payload?.result ?? payload?.abstract ?? payload?.content ?? payload?.text ?? "";
};

export class OpenVikingClient {
  constructor(config, { fetchImpl = globalThis.fetch, redactor = null } = {}) {
    this.config = config;
    this.fetchImpl = fetchImpl;
    this.redactor = redactor;
    this.failures = 0;
    this.lastError = null;
  }
  get enabled() {
    return Boolean(this.config.openviking.baseUrl);
  }
  credentialsFromFile() {
    if (this._fileKey !== undefined) return this._fileKey;
    this._fileKey = "";
    const file = this.config.openviking.credentialsFile;
    if (!file) return this._fileKey;
    try {
      const path = file.startsWith("~") ? join(homedir(), file.slice(1)) : file;
      const parsed = JSON.parse(readFileSync(path, "utf8"));
      this._fileKey = String(parsed?.api_key ?? parsed?.apiKey ?? "");
    } catch {
      this._fileKey = "";
    }
    return this._fileKey;
  }
  headers() {
    const h = { "content-type": "application/json", accept: "application/json" };
    const key = this.config.openviking.apiKey || (this.config.openviking.apiKeyEnv ? process.env[this.config.openviking.apiKeyEnv] : "") || this.credentialsFromFile() || "";
    if (key) {
      if (this.config.openviking.authScheme === "x-api-key") h["x-api-key"] = key;
      else if (this.config.openviking.authScheme === "both") {
        h.authorization = `Bearer ${key}`;
        h["x-api-key"] = key;
      } else h.authorization = `Bearer ${key}`;
    }
    return h;
  }
  async request(path, { method = "GET", query, body, timeoutMs, signal } = {}) {
    if (!this.enabled) throw new RetrievalError("openviking is not configured");
    const url = new URL(path, this.config.openviking.baseUrl);
    if (query) for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== null) url.searchParams.set(k, String(v));
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error("timeout")), timeoutMs ?? this.config.openviking.timeoutMs);
    const onAbort = () => controller.abort(signal.reason ?? new Error("aborted"));
    if (signal) {
      if (signal.aborted) controller.abort(signal.reason);
      else signal.addEventListener("abort", onAbort, { once: true });
    }
    try {
      const res = await this.fetchImpl(url, {
        method,
        headers: this.headers(),
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller.signal
      });
      const text = await res.text();
      if (!res.ok) {
        this.failures++;
        this.lastError = `HTTP ${res.status}`;
        throw new RetrievalError(`openviking ${method} ${url.pathname} failed: HTTP ${res.status}`, {
          status: res.status,
          body: this.redactor ? this.redactor.text(text.slice(0, 300)) : text.slice(0, 300)
        });
      }
      let json = null;
      try { json = text ? JSON.parse(text) : null; } catch { json = text; }
      return json;
    } catch (error) {
      if (error instanceof RetrievalError) throw error;
      this.failures++;
      this.lastError = error?.message ?? String(error);
      throw new RetrievalError(`openviking request failed: ${this.lastError}`, { path });
    } finally {
      clearTimeout(timer);
      if (signal) signal.removeEventListener?.("abort", onAbort);
    }
  }
  async find(query, { targetUri, limit = 5, timeoutMs, signal, readContent = false, contextType = null } = {}) {
    const body = { query: String(query ?? ""), limit, read_content: readContent };
    if (targetUri) body.target_uri = targetUri;
    if (contextType) body.context_type = contextType;
    return this.request(this.config.openviking.findPath, { method: "POST", body, timeoutMs, signal });
  }
  async search(body, { timeoutMs, signal } = {}) {
    return this.request(this.config.openviking.searchPath, { method: "POST", body, timeoutMs, signal });
  }
  async read(uri, { timeoutMs, signal } = {}) {
    return this.request(this.config.openviking.readPath, { method: "GET", query: { uri }, timeoutMs, signal });
  }
  async list(uri, { timeoutMs, signal } = {}) {
    return this.request(this.config.openviking.listPath, { method: "GET", query: { uri }, timeoutMs, signal });
  }
  static textOf(payload) {
    return pickText(payload);
  }
}
