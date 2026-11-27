const DEFAULT_PATTERNS = [
  /(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{16,}/g,
  /ghp_[A-Za-z0-9]{20,}/g,
  /AKIA[0-9A-Z]{16}/g,
  /(?<key>(?:api[_-]?key|token|password|secret|authorization))\s*[=:]\s*\S+/gi
];

export class Redactor {
  constructor(patterns = [], enabled = true) {
    this.enabled = enabled;
    this.patterns = [...DEFAULT_PATTERNS];
    for (const p of patterns) {
      try { this.patterns.push(new RegExp(p, "g")); } catch { /* ignore invalid user pattern */ }
    }
  }
  text(value) {
    if (!this.enabled) return String(value ?? "");
    let s = String(value ?? "");
    for (const re of this.patterns) {
      s = s.replace(re, (m, ...args) => {
        const groups = args[args.length - 1];
        if (groups && typeof groups === "object" && "key" in groups) return `${groups.key}=[REDACTED]`;
        return "[REDACTED]";
      });
    }
    return s;
  }
  object(value, depth = 0) {
    if (!this.enabled || depth > 6) return value;
    if (typeof value === "string") return this.text(value);
    if (Array.isArray(value)) return value.map((v) => this.object(v, depth + 1));
    if (value && typeof value === "object") {
      const out = {};
      for (const [k, v] of Object.entries(value)) {
        const sensitive = /^(?:api[_-]?key|apikey|access[_-]?token|refresh[_-]?token|token|secret|password|authorization|credential)$/i.test(k);
        out[k] = sensitive && typeof v === "string" ? "[REDACTED]" : this.object(v, depth + 1);
      }
      return out;
    }
    return value;
  }
}
