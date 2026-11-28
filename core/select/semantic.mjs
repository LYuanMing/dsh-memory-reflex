/**
 * Optional Tier-2 semantic coverage assessor. Default is explicitly disabled:
 * the deterministic gap gate (D-001) remains the default authority. When
 * enabled, the adapter annotates at most one candidate per open need and can
 * confirm or reject coverage; timeout, malformed JSON and non-2xx all fail
 * open to "unknown", never to "covered".
 */
export class SemanticAssessor {
  constructor(config, { fetchImpl = globalThis.fetch, logger = null, redactor = null } = {}) {
    this.config = config;
    this.fetchImpl = fetchImpl;
    this.logger = logger;
    this.redactor = redactor;
  }
  get enabled() {
    return this.config.tier2?.enabled === true && Boolean(this.config.tier2?.endpoint);
  }
  async assess({ need, fact, signal } = {}) {
    if (!this.enabled) return { ok: null, method: "disabled", reason: "tier2_disabled" };
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error("timeout")), this.config.budgets.tier2TimeoutMs);
    const onAbort = () => controller.abort(signal?.reason ?? new Error("aborted"));
    signal?.addEventListener?.("abort", onAbort, { once: true });
    try {
      const key = this.config.tier2.apiKeyEnv ? process.env[this.config.tier2.apiKeyEnv] : "";
      const messages = [
        { role: "system", content: "Return JSON {\"covers\":boolean,\"confidence\":0..1,\"reason\":string}. Judge only whether the fact answers the stated gap." },
        { role: "user", content: JSON.stringify({ kind: need?.kind, gap: need?.gap?.type, question: need?.question, fact: fact?.statement }) }
      ];
      // Ollama's OpenAI-compatible endpoint ignores think=false for reasoning
      // models and burns the budget inside "reasoning"; its native /api/chat
      // honors think=false and format=json. Keep both styles explicit.
      const ollama = this.config.tier2.apiStyle === "ollama";
      const body = ollama
        ? { model: this.config.tier2.model || "qwen3.5:4b", messages, stream: false, think: false, format: "json", options: { temperature: 0, num_predict: 160 } }
        : { model: this.config.tier2.model || "semantic-assessor", messages, temperature: 0 };
      const res = await this.fetchImpl(this.config.tier2.endpoint, {
        method: "POST",
        headers: { "content-type": "application/json", ...(key ? { authorization: "Bearer " + key } : {}) },
        body: JSON.stringify(body),
        signal: controller.signal
      });
      if (!res.ok) throw new Error("HTTP " + res.status);
      const json = await res.json();
      const text = ollama ? json?.message?.content ?? "" : json?.choices?.[0]?.message?.content ?? json?.content ?? "";
      const parsed = typeof text === "string" ? JSON.parse(text) : text;
      if (typeof parsed?.covers !== "boolean" || !Number.isFinite(parsed?.confidence)) {
        return { ok: null, method: "tier2", reason: "malformed_response" };
      }
      return { ok: parsed.covers, confidence: Math.max(0, Math.min(1, parsed.confidence)), method: "tier2", reason: String(parsed.reason ?? "") };
    } catch (error) {
      this.logger?.("tier2_failed", { error: String(error?.message ?? error) });
      return { ok: null, method: "tier2", reason: "fail_open" };
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener?.("abort", onAbort);
    }
  }
}
