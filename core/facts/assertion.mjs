import { normalizeSpace } from "../util/text.mjs";

/**
 * Assertion typing is deliberately conservative. A statement that records a
 * question, a quote, a comment about another fact, a plan or a hypothesis is
 * not a current knowledge assertion, even when it contains the right entity
 * and attribute words. This is the P021 guard.
 */
export const ASSERTION_TYPES = ["assertion", "recommendation", "historical_question", "quoted", "comment", "plan", "hypothesis", "outdated"];

const QUOTED = /(问题|提问|原文|引用|摘录|记录)[「“"]|[「“"][^」”"]{6,}(有哪些|是什么|怎么|如何|为什么|是否)[^」”"]*[」”"]/;
const META = /(抽查|(?:上面|前文|上文|之前|前面)提到|提到(?:过|该|此)|引用|评论|备注|注[:：]|补充说明|原文|问题[「“"]|S\d+\s*中\s*F\d+|F\d{3,}.*(?:早期|旧|已过时|可能已过时|设计建议))/i;
const QUESTION = /[?？]|(是否|有哪些|是什么|怎么|如何|为什么|哪个|多少)/;
const PLAN = /(计划|打算|拟|将要|待办|准备|后续会|将会|下一步(?:计划|将|会|拟|打算))/;
const HYPOTHESIS = /(假设|假如|推测|猜测|可能|也许|待验证|未验证)/;
const OUTDATED = /(已过时|旧值|此前|曾经|不再是|已被.{0,12}(取代|替换))/;
const VERSION = /(?:版本|version|@)\s*(?:为|是|：|:)?\s*[vV]?(\d+\.\d+(?:\.\d+)?)|\bv\d+\.\d+(?:\.\d+)?\b|\b\d+\.\d+\.\d+\b/i;

export function classifyAssertion(statement, { sourceKind = null, tags = [] } = {}) {
  const s = normalizeSpace(statement);
  if (!s) return "assertion";
  if (sourceKind && /(compaction|summary)/i.test(sourceKind) && /摘要|总结/.test(s)) return "comment";
  if (QUOTED.test(s)) return "quoted";
  if (META.test(s)) return "comment";
  if (QUESTION.test(s) && /(问题|是否|哪些|是什么|怎么|如何|为什么|多少)/.test(s)) return "historical_question";
  if (PLAN.test(s)) return "plan";
  if (HYPOTHESIS.test(s) && !/已验证|已确认|实测/.test(s)) return "hypothesis";
  if (OUTDATED.test(s)) return "outdated";
  return "assertion";
}

export function isMetaFact(statement) {
  const t = classifyAssertion(statement);
  return t === "comment" || t === "quoted" || t === "historical_question";
}

/** A current assertion may be injected; historical/meta text may not, unless asked for. */
export function assertionUsable(type, need = null) {
  if (type === "assertion") return true;
  const q = String(need?.question ?? "");
  if (type === "outdated") return /(旧|历史|之前|过时|曾经|版本变化)/.test(q);
  if (type === "recommendation") return /(建议|应该|应当|推荐|应设|设为|调整)/.test(q);
  if (type === "historical_question" || type === "quoted" || type === "comment") {
    return /(历史|之前|曾经|评论|问题记录|提问|引用)/.test(q);
  }
  return false;
}

export function versionOf(text) {
  const m = String(text ?? "").match(VERSION);
  if (!m) return null;
  return m[1] ?? m[0].replace(/^[vV]/, "");
}

export function factTemporal(fact) {
  const version = versionOf(fact?.statement);
  const from = Number.isFinite(fact?.validFrom) ? fact.validFrom : (Number.isFinite(fact?.observedAt) ? fact.observedAt : null);
  const order = Number.isFinite(fact?.sourceOrder) ? fact.sourceOrder : null;
  return { version, validFrom: from, validTo: Number.isFinite(fact?.validTo) ? fact.validTo : null, sourceOrder: order, revision: fact?.revision ?? null, docRevision: fact?.docRevision ?? null };
}

/**
 * Returns "newer" when a is newer than b, "older" when older, "same" when the
 * observable version/order is equal, and "unknown" when there is no basis.
 */
export function compareTemporal(a, b) {
  const ta = factTemporal(a), tb = factTemporal(b);
  if (ta.validFrom != null && tb.validFrom != null && ta.validFrom !== tb.validFrom) return ta.validFrom > tb.validFrom ? "newer" : "older";
  if (ta.sourceOrder != null && tb.sourceOrder != null && ta.sourceOrder !== tb.sourceOrder) return ta.sourceOrder > tb.sourceOrder ? "newer" : "older";
  if (ta.version && tb.version && ta.version !== tb.version) {
    const cmp = compareVersion(ta.version, tb.version);
    if (cmp !== 0) return cmp > 0 ? "newer" : "older";
  }
  if (ta.docRevision && tb.docRevision && ta.docRevision !== tb.docRevision) return "unknown";
  return ta.version && tb.version ? "same" : "unknown";
}

export function compareVersion(a, b) {
  const pa = String(a).split(".").map(Number);
  const pb = String(b).split(".").map(Number);
  const n = Math.max(pa.length, pb.length);
  for (let i = 0; i < n; i++) {
    const x = pa[i] ?? 0, y = pb[i] ?? 0;
    if (x !== y) return x > y ? 1 : -1;
  }
  return 0;
}

export function extractNumbers(text) {
  return [...String(text ?? "").matchAll(/(?<![A-Za-z0-9_.-])\d+(?:\.\d+)?(?![A-Za-z0-9_-]|\.\d)/g)].map((m) => m[0]);
}
