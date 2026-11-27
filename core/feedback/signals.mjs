import { normalizeSpace } from "../util/text.mjs";

const ID_RE = /\bF\d{3,}\b/g;

function textOf(value) {
  if (typeof value === "string") return value;
  if (!Array.isArray(value)) return "";
  return value.map((p) => (typeof p?.text === "string" ? p.text : "")).join("\n");
}

function phraseCandidates(fact) {
  const out = new Set();
  for (const e of fact.entities ?? []) if (String(e).length >= 3) out.add(String(e));
  const clauses = String(fact.statement ?? "").split(/[，。；,.;!?！？]/).map((s) => normalizeSpace(s)).filter((s) => s.length >= 6);
  for (const c of clauses) out.add(c.slice(0, 24));
  return [...out];
}

export function evaluateUsage({ record, text, toolArgs = "", step, outcome = "unknown", maxAgeSteps = 2 }) {
  if (!record || record.feedback) return record?.feedback ?? null;
  if (Number.isFinite(step) && Number(record.step) + maxAgeSteps < step) {
    return { used: [], signal: "stale", weight: -0.2, suspectedUnused: true, atStep: step, outcome };
  }
  const body = normalizeSpace(text ?? "");
  const args = normalizeSpace(toolArgs ?? "");
  const ids = body.match(ID_RE) ?? [];
  const direct = [];
  for (const f of record.facts ?? []) {
    const names = [f.nativeId, f.id].filter(Boolean).map(String);
    if (names.some((n) => ids.includes(n) || body.includes("memory://" + n))) direct.push(f.id);
  }
  if (direct.length) return { used: direct, signal: "direct", weight: 1, suspectedUnused: false, atStep: step, outcome };
  const phrase = [];
  for (const f of record.facts ?? []) {
    if (phraseCandidates(f).some((p) => body.includes(p))) phrase.push(f.id);
  }
  if (phrase.length) return { used: phrase, signal: "phrase", weight: 0.7, suspectedUnused: false, atStep: step, outcome };
  const entity = [];
  for (const f of record.facts ?? []) {
    if ((f.entities ?? []).some((e) => String(e).length >= 3 && args.includes(String(e)))) entity.push(f.id);
  }
  if (entity.length) return { used: entity, signal: "entity", weight: 0.5, suspectedUnused: false, atStep: step, outcome };
  if (outcome === "tool_ok" && /成功|完成|ok|done|passed/i.test(body)) {
    return { used: [], signal: "indirect", weight: 0.3, suspectedUnused: false, atStep: step, outcome };
  }
  return { used: [], signal: "none", weight: 0, suspectedUnused: false, atStep: step, outcome };
}

export class FeedbackRecorder {
  constructor({ logger = null, maxAgeSteps = 2 } = {}) {
    this.logger = logger;
    this.maxAgeSteps = maxAgeSteps;
  }

  observe({ state, text, toolArgs = "", step, outcome = "unknown" }) {
    if (!state?.injections?.size) return [];
    const written = [];
    for (const record of state.injections.values()) {
      if (record.feedback) continue;
      const verdict = evaluateUsage({ record, text, toolArgs, step, outcome, maxAgeSteps: this.maxAgeSteps });
      if (!verdict || verdict.signal === "none") continue;
      record.feedback = verdict;
      const row = {
        session: state.sessionId,
        needId: record.needId,
        injected: (record.facts ?? []).map((f) => f.id),
        used: verdict.used,
        signal: verdict.signal,
        atStep: verdict.atStep,
        outcome: verdict.outcome,
        weight: verdict.weight,
        rent: record.tokens ?? 0,
        messageId: record.messageId ?? null
      };
      this.logger?.("feedback", row);
      written.push(row);
    }
    return written;
  }

  finalizeStale({ state, step }) {
    if (!state?.injections?.size) return [];
    const written = [];
    for (const record of state.injections.values()) {
      if (record.feedback) continue;
      if (Number(record.step) + this.maxAgeSteps >= step) continue;
      const verdict = { used: [], signal: "none", weight: -0.2, suspectedUnused: true, atStep: step, outcome: "unknown" };
      record.feedback = verdict;
      const row = {
        session: state.sessionId, needId: record.needId,
        injected: (record.facts ?? []).map((f) => f.id), used: [],
        signal: "none", atStep: step, outcome: "unknown", weight: -0.2,
        rent: record.tokens ?? 0, messageId: record.messageId ?? null
      };
      this.logger?.("feedback", row);
      written.push(row);
    }
    return written;
  }
}

export { textOf };
