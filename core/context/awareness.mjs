import { bigramContainment, normalizeSpace, detectHedge } from "../util/text.mjs";
import { classifyAssertion, extractNumbers, versionOf, compareVersion } from "../facts/assertion.mjs";

export const CONTEXT_STATES = [
  "fully_known", "partially_known", "condition_missing", "evidence_insufficient",
  "conflicted", "outdated", "visibility_unknown", "unknown"
];

const CONFIG_KEY = /([A-Za-z][A-Za-z0-9_.-]{2,})\s*(?:(?:默认值?|取值|上限|下限|阈值|值)\s*(?:为|是|=|:|：)|(?:=|:|：|为|是|设为|设置为|默认(?![价值])|is|are|equals))\s*([^\s，,；;。]+)/gi;
const CN_KEY = /([\u4e00-\u9fff]{2,12})\s*(?:为|是|设为|设置为|默认)\s*([^\s，,；;。]+)/g;
const COND = /(如果|若|当|仅当|前提|只有[^。；]{0,60}才|unless|if|when)/i;
const OLD_LABEL = /(旧版本|旧版|历史值|历史版本|已过时|过时|以前|旧的)/i;
const NEGATION = /(?:不是|并非|不为|不等于|not|is not|isn't|aren't)\s*$/i;
const EVIDENCE = /(已验证|实测|静态代码核对|配置|观察|结论|证据[:：]|来源[:：])/;

const INSTRUCTION_START = /^(先|请先|然后|再|请|只|务必|必须|不要|注意|执行|运行|调用|回答|输出|返回|使用)/;
const INSTRUCTION_VERB = /(执行|运行|调用|回答|输出|返回|使用|读取|检查)/;
const COMMAND_START = /^(exit\b|cd\b|echo\b|Start-Process\b|Get-|Set-|Write-|Remove-|New-|Invoke-|pwsh\b|powershell\b|node\b|python\b)/i;

export function declarativeUserText(text, excluded = new Set()) {
  const segments = String(text ?? "").split(/(?<=[。！？!?；;\n])/).map((s) => s.trim()).filter(Boolean);
  const kept = [];
  for (const segment of segments) {
    if (/[?？]/.test(segment)) continue;
    const normalized = normalizeSpace(segment);
    if (!normalized) continue;
    if (excluded.has(normalized)) continue;
    if (COMMAND_START.test(normalized)) continue;
    if (INSTRUCTION_START.test(normalized) && INSTRUCTION_VERB.test(normalized)) continue;
    kept.push(normalized);
  }
  return kept.join(" ");
}

export function contextUnitsFromMessages(messages, { sourceKind = "user", seqBase = 0, visibility = "visible" } = {}) {
  const units = [];
  for (let i = 0; i < (messages ?? []).length; i++) {
    const m = messages[i];
    const text = Array.isArray(m?.content) ? m.content.map((p) => p?.text ?? "").join("\n") : String(m?.content ?? m?.text ?? "");
    if (!text.trim()) continue;
    const kind = m?.source?.kind ?? sourceKind;
    units.push({
      id: "ctx-" + (m?.id ?? seqBase + i), seq: Number.isFinite(m?.seq) ? m.seq : seqBase + i,
      role: m?.role ?? null, sourceKind: kind, kind: kind === "user" ? "user" : "context",
      text: normalizeSpace(text), visibility, assertionType: classifyAssertion(text, { sourceKind: kind }), messageId: m?.id ?? null
    });
  }
  return units;
}

function sourceKindOf(event) {
  if (event?.type === "user/message") return event?.data?.source?.kind ?? "user";
  if (event?.type === "assistant/message") return event?.data?.message?.source?.kind ?? "assistant";
  if (event?.type === "tool/message") return event?.data?.message?.source?.kind ?? "tool";
  return event?.data?.source?.kind ?? event?.source?.kind ?? event?.type ?? "unknown";
}

function messageOf(event) {
  if (event?.type === "user/message") return event.data ?? null;
  if (event?.type === "assistant/message") return event.data?.message ?? event.data ?? null;
  if (event?.type === "tool/message") return event.data?.message ?? event.data ?? null;
  return event.data?.message ?? event.data ?? null;
}

function textOf(message) {
  if (!message) return "";
  if (Array.isArray(message.content)) return message.content.map((p) => p?.text ?? "").join("\n");
  if (Array.isArray(message.summary)) return message.summary.map((p) => p?.text ?? "").join("\n");
  return String(message.text ?? message.summary ?? "");
}

export function contextUnitsFromLog(log, { injectionSourceKind = "plugin:dsh-memory-reflex", includeUnknown = true } = {}) {
  const events = Array.isArray(log) ? log : [];
  const removed = new Set();
  const shadowed = new Set();
  for (const e of events) {
    if (e?.type !== "compaction/summary") continue;
    for (const seq of e?.data?.shadowedSeqs ?? []) if (Number.isInteger(seq)) shadowed.add(seq);
  }
  // Real DSH compaction names the authoritative shadowed seqs. surfaceOp ranges
  // are surface positions (and may be reversed), so use them only as a fallback
  // for older/synthetic logs that carry no compaction summary.
  for (const e of events) {
    const op = e?.surfaceOp;
    if (op && typeof op === "object" && op.op === "replace") {
      if (shadowed.size > 0) continue;
      const start = Number(op.startSeq);
      const end = Number(op.endSeq);
      if (!Number.isInteger(start) || !Number.isInteger(end) || start > end) continue;
      for (let s = start; s <= end; s++) removed.add(s);
    }
  }
  for (const seq of shadowed) removed.add(seq);
  const units = [];
  for (let i = 0; i < events.length; i++) {
    const e = events[i];
    const msg = messageOf(e);
    const text = normalizeSpace(textOf(msg));
    if (!text) continue;
    const inRemoved = removed.has(e?.seq);
    const isCompaction = sourceKindOf(e) === "compaction" || /(compaction|summary)/i.test(String(e?.type ?? ""));
    const sourceKind = sourceKindOf(e);
    const visibility = isCompaction ? "summary" : inRemoved ? "unknown" : "visible";
    if (!includeUnknown && visibility === "unknown") continue;
    units.push({
      id: "ctx-" + (e?.seq ?? i) + "-" + (msg?.id ?? i), seq: e?.seq ?? i,
      role: msg?.role ?? e?.role ?? null, sourceKind, kind: sourceKind === "user" ? "user" : "context",
      text, visibility, assertionType: classifyAssertion(text, { sourceKind }),
      messageId: msg?.id ?? null, reflexInjection: sourceKind === injectionSourceKind
    });
  }
  return units;
}

export function mergeContextUnits(...lists) {
  const map = new Map();
  for (const list of lists) for (const u of list ?? []) if (!map.has(u.id)) map.set(u.id, u);
  return [...map.values()].sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));
}

function canonicalKey(key) {
  const k = String(key ?? "").toLowerCase().trim().replace(/^的/,"");
  const aliases = {
    "并发上限": "max_concurrent", "最大并发": "max_concurrent", "并发数": "max_concurrent",
    "并发请求": "max_concurrent", "并发": "max_concurrent",
    "超时": "timeout", "超时时间": "timeout",
    "最大token": "max_tokens", "最大tokens": "max_tokens", "token上限": "max_tokens",
    "tokens上限": "max_tokens", "最大token数": "max_tokens"
  };
  return aliases[k.replace(/(?:是|为|默认|的)$/,"")] ?? k.replace(/(?:是|为|默认|的)$/,"");
}

const QUANTITY = /^\s*(-?\d+(?:\.\d+)?)\s*(ms|毫秒|s|sec|secs|second|seconds|秒|min|mins|minute|minutes|分钟|h|hr|hrs|hour|hours|小时)\s*$/i;
function canonicalQuantity(value) {
  const m = String(value ?? "").match(QUANTITY);
  if (!m) return value;
  const n = Number(m[1]);
  const u = m[2].toLowerCase();
  let seconds = n;
  if (["ms", "毫秒"].includes(u)) seconds = n / 1000;
  else if (["min", "mins", "minute", "minutes", "分钟"].includes(u)) seconds = n * 60;
  else if (["h", "hr", "hrs", "hour", "hours", "小时"].includes(u)) seconds = n * 3600;
  return String(Number(seconds.toFixed(6))) + "s";
}

function pairs(text) {
  const out = new Map();
  for (const re of [CONFIG_KEY, CN_KEY]) {
    for (const m of String(text ?? "").matchAll(re)) {
      const key = canonicalKey(m[1]);
      let value = m[2]
        .replace(/[（(][^）)]*[）)]\s*$/, "")
        .replace(/[`\"'\)\]）】]+$/g, "")
        .replace(/(默认值|默认|可选|建议)$/, "")
        .replace(/[.。]+$/g, "");
      value = value.replace(/^(\d+(?:\.\d+)?)k$/i, (_, n) => String(Number(n) * 1000));
      if (/^\d+(?:\.\d+)?$/.test(value)) {
        const rest = String(text ?? "").slice(m.index + m[0].length);
        const unit = rest.match(/^\s*(milliseconds?|msecs?|ms|毫秒|秒|seconds?|secs?|s|分钟|minutes?|mins?|min|小时|hours?|hrs?|hr|h)(?![A-Za-z])/i);
        if (unit) value += unit[1];
      }
      value = canonicalQuantity(value);
      if (key.length < 2 || !value) continue;
      if (!out.has(key)) out.set(key, new Set());
      out.get(key).add(value.toLowerCase());
    }
  }
  return out;
}

function datesOf(text) {
  const out = new Set();
  const patterns = [
    /(?<!\d)(20\d{2})-(\d{1,2})-(\d{1,2})(?!\d)/g,
    /(20\d{2})年(\d{1,2})月(\d{1,2})日/g
  ];
  for (const re of patterns) {
    for (const m of String(text ?? "").matchAll(re)) {
      const month = String(Number(m[2])).padStart(2, "0");
      const day = String(Number(m[3])).padStart(2, "0");
      out.add(`${m[1]}-${month}-${day}`);
    }
  }
  return [...out];
}

function conditionText(fact) {
  const m = String(fact?.statement ?? "").match(/((?:如果|若|当|仅当|前提是|条件是|只有)[^。；;]{2,120})/);
  return m ? m[1] : "";
}

function textHasCondition(text, cond) {
  if (!cond) return true;
  const c = normalizeSpace(cond);
  if (text.includes(c)) return true;
  const grams = c.replace(/[\s，。；;、]/g, "").slice(0, 12);
  return grams.length >= 4 && text.replace(/[\s，。；;、]/g, "").includes(grams);
}

function escapeRegex(s) { return String(s ?? "").replace(/[.*+?^$()|[\]{}\\]/g, "\\$&"); }
function negatedPair(text, key, value) {
  const k = String(key ?? "");
  const raw = String(value ?? "");
  if (!k || !raw) return false;
  const numeric = raw.match(/^-?\d+(?:\.\d+)?/);
  const v = numeric ? numeric[0] : raw;
  const at = String(text ?? "").indexOf(k);
  if (at < 0) return false;
  const window = String(text ?? "").slice(at, at + k.length + 60);
  return new RegExp("(?:不是|并非|不为|不等于|not|is not|isn't|aren't)\\s*" + escapeRegex(v) + "(?![0-9.])", "i").test(window);
}

function unitScore(fact, unit, embeddings) {
  const lexical = bigramContainment(fact.statement, unit.text);
  const entityHit = (fact.entities ?? []).some((e) => e && unit.text.toLowerCase().includes(String(e).toLowerCase()));
  let cosine = 0;
  if (embeddings?.units?.has(unit.id) && embeddings?.fact) {
    const a = embeddings.fact, b = embeddings.units.get(unit.id);
    if (Array.isArray(a) && Array.isArray(b) && a.length === b.length) {
      let dot = 0, na = 0, nb = 0;
      for (let i = 0; i < a.length; i++) { dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
      cosine = na && nb ? dot / Math.sqrt(na * nb) : 0;
    }
  }
  const score = entityHit ? Math.max(lexical, cosine) : Math.min(0.34, Math.max(lexical, cosine));
  return { score, lexical, entityHit, cosine };
}

export class ContextKnowledge {
  constructor({ units = [], embedder = null, maxUnits = 200, candidateLimit = 12 } = {}) {
    this.units = units.slice(-maxUnits);
    for (let i = 0; i + 1 < this.units.length; i++) {
      const a = this.units[i], b = this.units[i + 1];
      if (a.kind !== "user" || b.kind !== "user" || a.visibility !== "visible" || b.visibility !== "visible") continue;
      const text = normalizeSpace(a.text + " " + b.text);
      if (text.length > 400) continue;
      this.units.push({ ...b, id: "ctx-join-" + a.id + "-" + b.id, seq: b.seq, text, assertionType: classifyAssertion(text, { sourceKind: "user" }) });
    }
    this.embedder = embedder;
    this.candidateLimit = candidateLimit;
    this.unitVectors = new Map();
    this.factVectors = new Map();
    this.embeddingAvailable = false;
    this.embeddingError = null;
    this.prepared = false;
  }

  async prepare() {
    if (this.prepared) return this;
    this.prepared = true;
    if (!this.embedder || !this.units.length) return this;
    try {
      const vectors = await this.embedder.embed(this.units.map((u) => u.text));
      for (let i = 0; i < this.units.length; i++) this.unitVectors.set(this.units[i].id, vectors[i]);
      this.embeddingAvailable = true;
    } catch (error) {
      this.embeddingError = String(error?.message ?? error);
      this.embeddingAvailable = false;
    }
    return this;
  }

  async prepareFacts(facts) {
    if (!this.embedder || !Array.isArray(facts) || !facts.length) return this;
    const pending = facts.filter((f) => f?.statement && !this.factVectors.has(f.id));
    if (!pending.length) return this;
    try {
      const vectors = await this.embedder.embed(pending.map((f) => f.statement));
      for (let i = 0; i < pending.length; i++) this.factVectors.set(pending[i].id, vectors[i]);
    } catch (error) {
      this.embeddingError = String(error?.message ?? error);
    }
    return this;
  }

  candidates(fact) {
    const scored = [];
    for (const u of this.units) {
      const s = unitScore(fact, u, { units: this.unitVectors, fact: this.factVectors.get(fact.id) ?? null });
      if (s.score >= 0.2 || s.entityHit) scored.push({ unit: u, ...s });
    }
    scored.sort((a, b) => b.score - a.score || b.unit.text.length - a.unit.text.length);
    return scored.slice(0, this.candidateLimit);
  }

  classify(fact, { need = null } = {}) {
    const fpairs = pairs(fact.statement);
    const fnumbers = new Set(extractNumbers(fact.statement));
    const fdates = datesOf(fact.statement);
    const fversion = versionOf(fact.statement);
    const cond = conditionText(fact);
    const evidenceWeak = ["unverified", "assumption", "inference", "reported"].includes(fact.evidenceLevel);
    const candidates = this.candidates(fact);
    let best = null;
    let sawVisible = false;
    let sawUnknownVisibility = false;
    let sawSummary = false;
    for (const c of candidates) {
      const u = c.unit;
      if (u.visibility === "unknown") { sawUnknownVisibility = true; continue; }
      if (u.visibility === "summary") { sawSummary = true; continue; }
      sawVisible = true;
      const unitType = u.assertionType ?? classifyAssertion(u.text, { sourceKind: u.sourceKind });
      if (unitType !== "assertion" && unitType !== "outdated") {
        if (!best || c.score > best.score) best = { state: "evidence_insufficient", reason: "non_assertion_context:" + unitType, unit: u, score: c.score };
        continue;
      }
      const upairs = pairs(u.text);
      const sharedKeys = [...fpairs.keys()].filter((k) => upairs.has(k));
      const unitNumbers = new Set(extractNumbers(u.text));
      const unitDates = datesOf(u.text);
      const sharedNumbers = [...fnumbers].filter((n) => unitNumbers.has(n));
      const matchedNumbers = new Set();
      for (const k of sharedKeys) {
        const fv = [...fpairs.get(k)];
        const uv = [...upairs.get(k)];
        if (!fv.some((v) => uv.includes(v))) continue;
        for (const v of [...fv, ...uv]) { const n = Number(String(v).match(/^-?\d+(?:\.\d+)?/)?.[0]); if (Number.isFinite(n)) matchedNumbers.add(String(n)); }
      }
      const negated = [...fpairs].some(([k, values]) => [...values].some((v) => negatedPair(u.text, k, v)));
      const conflict = negated || sharedKeys.some((k) => { const fv = [...fpairs.get(k)]; const uv = [...upairs.get(k)]; return !fv.some((v) => uv.includes(v)); }) || (sharedKeys.length > 0 && fnumbers.size > 0 && unitNumbers.size > 0 && sharedNumbers.length === 0 && matchedNumbers.size === 0);
      const uversion = versionOf(u.text);
      const sameVersion = Boolean(fversion && uversion && compareVersion(fversion, uversion) === 0);
      const versionOlder = fversion && uversion ? compareVersion(uversion, fversion) < 0 : false;
      const versionNewer = fversion && uversion ? compareVersion(uversion, fversion) > 0 : false;
      if (conflict) {
        if (negated) {
          if (!best || c.score > best.score) best = { state: "conflicted", reason: "negated_value_in_context", unit: u, score: c.score };
          continue;
        }
        const oldContext = OLD_LABEL.test(u.text), oldFact = OLD_LABEL.test(fact.statement);
        if (oldContext && !oldFact) {
          if (!best || c.score > best.score) best = { state: "outdated", reason: "context_has_older_value", unit: u, score: c.score };
          continue;
        }
        if (oldFact && !oldContext) {
          if (!best || c.score > best.score) best = { state: "outdated", reason: "fact_is_older_than_context", unit: u, score: c.score, factOlder: true };
          continue;
        }
        if (versionNewer) {
          if (!best || c.score > best.score) best = { state: "outdated", reason: "fact_is_older_than_context", unit: u, score: c.score, unitVersion: uversion, factVersion: fversion, factOlder: true };
        } else {
          const state = versionOlder ? "outdated" : "conflicted";
          if (!best || c.score > best.score) best = { state, reason: state === "outdated" ? "context_has_older_value" : "value_conflict", unit: u, score: c.score, unitVersion: uversion, factVersion: fversion };
        }
        continue;
      }
      if (versionNewer) {
        if (!best || c.score > best.score) best = { state: "outdated", reason: "fact_is_older_than_context", unit: u, score: c.score, factOlder: true };
        continue;
      }
      if (versionOlder && !sharedNumbers.length) {
        if (!best || c.score > best.score) best = { state: "outdated", reason: "context_has_older_version", unit: u, score: c.score, unitVersion: uversion, factVersion: fversion };
        continue;
      }
      // Being "known" requires the visible context to cover the whole fact, not
      // just one of its keys. A two-key fact whose context shows only one value
      // is partially known; treating any shared number as complete knowledge
      // suppresses the missing half (E4 2026-12-01).
      const missingKeys = [...fpairs.keys()].filter((k) => !upairs.has(k) || [...fpairs.get(k)].some((v) => !upairs.get(k).has(v)));
      const missingNumbers = [...fnumbers].filter((n) => !unitNumbers.has(n) && !matchedNumbers.has(n));
      // A date-conditioned rule is not made fully visible by a nearby build date.
      // The year is often shared while the month/day differ, and the rule itself
      // (for example "does not need --safe-mode") is not in the observation.
      const missingDates = fdates.filter((d) => !unitDates.includes(d));
      const fullCoverage = (fpairs.size === 0 || missingKeys.length === 0) && (fnumbers.size === 0 || missingNumbers.length === 0);
      const dateCoverage = fdates.length === 0 || missingDates.length === 0;
      const dateMismatch = fdates.length > 0 && unitDates.length > 0 && !dateCoverage;
      const partialCoverage = !(fullCoverage && dateCoverage) && (sharedKeys.length > 0 || sharedNumbers.length > 0 || dateMismatch || (sameVersion && c.entityHit && c.score >= 0.55));
      const assertion = fullCoverage && dateCoverage && (fpairs.size > 0 || fnumbers.size > 0 || (sameVersion && c.entityHit && c.score >= 0.55));
      if (!assertion && partialCoverage) {
        if (!best || c.score > best.score) best = { state: "partially_known", reason: "partial_assertion_visible", unit: u, score: c.score, knownNumbers: [...new Set([...sharedNumbers, ...matchedNumbers])], knownKeys: sharedKeys, missingKeys, missingNumbers, missingDates };
        continue;
      }
      if (!assertion && c.score < 0.55) {
        if (!best || c.score > best.score) best = { state: "evidence_insufficient", reason: "mention_without_value", unit: u, score: c.score };
        continue;
      }
      if (cond && !textHasCondition(u.text, cond)) {
        if (!best || c.score > best.score) best = { state: "condition_missing", reason: "condition_not_visible", unit: u, score: c.score, missing: [cond] };
        continue;
      }
      if (evidenceWeak && !EVIDENCE.test(u.text)) {
        if (!best || c.score > best.score) best = { state: "evidence_insufficient", reason: "fact_evidence_weak", unit: u, score: c.score };
        continue;
      }
      if (detectHedge(u.text) && fact.evidenceLevel === "verified") {
        if (!best || c.score > best.score) best = { state: "evidence_insufficient", reason: "context_hedged", unit: u, score: c.score };
        continue;
      }
      const state = assertion ? "fully_known" : "partially_known";
      if (!best || c.score > best.score) best = { state, reason: assertion ? "same_assertion_visible" : "partial_assertion_visible", unit: u, score: c.score, knownNumbers: [...new Set([...sharedNumbers, ...matchedNumbers])], knownKeys: sharedKeys };
    }
    if (!best) {
      if (sawUnknownVisibility) return { state: "visibility_unknown", increment: 1, reason: "context_visibility_unknown", factId: fact.id, candidates: candidates.length };
      if (sawSummary) return { state: "visibility_unknown", increment: 1, reason: "knowledge_only_in_compaction_summary", factId: fact.id, candidates: candidates.length };
      if (candidates.length > 0) return { state: "partially_known", increment: 0.5, reason: "weak_mention_only", factId: fact.id, candidates: candidates.length };
      return { state: "unknown", increment: 1, reason: "not_in_visible_context", factId: fact.id, candidates: 0 };
    }
    const increment = best.state === "fully_known" ? 0
      : best.state === "partially_known" ? 0.35
      : best.state === "condition_missing" ? 0.5
      : best.state === "evidence_insufficient" ? 0.7
      : best.state === "outdated" ? (best.factOlder ? 0 : 1)
      : best.state === "conflicted" ? 1
      : best.state === "visibility_unknown" ? 1 : 1;
    return {
      state: best.state, increment, reason: best.reason, factId: fact.id,
      unitId: best.unit?.id ?? null, unitSeq: best.unit?.seq ?? null,
      similarity: best.score ?? null, missing: best.missing ?? [],
      unitVersion: best.unitVersion ?? null, factVersion: best.factVersion ?? null,
      factOlder: best.factOlder === true,
      knownNumbers: best.knownNumbers ?? [], knownKeys: best.knownKeys ?? [],
      missingKeys: best.missingKeys ?? [], missingNumbers: best.missingNumbers ?? [], missingDates: best.missingDates ?? [],
      assertionType: best.unit?.assertionType ?? null, candidates: candidates.length,
      visibleCandidates: sawVisible
    };
  }

  annotate(fact, { need = null } = {}) {
    const verdict = this.classify(fact, { need });
    fact.contextStateByNeed = { ...(fact.contextStateByNeed ?? {}), [need?.id ?? "__global__"]: verdict };
    return verdict;
  }

  summary() {
    return {
      units: this.units.length,
      visible: this.units.filter((u) => u.visibility === "visible").length,
      summaries: this.units.filter((u) => u.visibility === "summary").length,
      unknown: this.units.filter((u) => u.visibility === "unknown").length,
      embeddingAvailable: this.embeddingAvailable,
      embeddingError: this.embeddingError
    };
  }
}

export async function analyzeContext({ messages = [], log = null, injectionSourceKind = "plugin:dsh-memory-reflex", embedder = null } = {}) {
  const fromLog = log ? contextUnitsFromLog(log, { injectionSourceKind }) : [];
  const fromMessages = contextUnitsFromMessages(messages, { sourceKind: "user" });
  const ctx = new ContextKnowledge({ units: mergeContextUnits(fromLog, fromMessages), embedder });
  await ctx.prepare();
  return ctx;
}
