import { factIdentity } from "./identity.mjs";
import { verifyExtraction } from "./verify.mjs";
import { detectCondition, detectException, detectHedge, detectNegation, normalizeSpace } from "../util/text.mjs";
import { inferGapKinds, classifyTags } from "./parser.mjs";

const CANDIDATE = /(?:^|\n)\s*(?:[-*]\s*)?(?:事实|结论|注意|记录)[：:]\s*(.+)$/gm;

/**
 * Rule-based, fail-closed extraction for explicitly marked tool-result lines.
 * It is not a model: every claim keeps its source span, evidence status and
 * negation/condition/exception markers, and is rejected if verification fails.
 */
export function extractMarkedFacts({ text, uri, docRevision, scopeUri, evidenceStatus = "unverified", limit = 8 } = {}) {
  const source = String(text ?? "");
  const out = [];
  for (const match of source.matchAll(CANDIDATE)) {
    if (out.length >= limit) break;
    const statement = normalizeSpace(match[1]);
    if (statement.length < 8 || statement.length > 400) continue;
    const spanStart = match.index + match[0].lastIndexOf(match[1]);
    const spanEnd = spanStart + match[1].length;
    const conditions = detectCondition(statement) ? ["原文条件未结构化，见来源"] : [];
    const exceptions = detectException(statement) ? ["原文例外未结构化，见来源"] : [];
    const check = verifyExtraction({ claim: statement, sourceText: source, spanStart, spanEnd, conditions, exceptions, evidenceStatus });
    if (!check.ok) continue;
    const identity = factIdentity({ nativeId: null, scopeUri, docRevision, statement, extractionVersion: "extract-v1" });
    out.push({
      id: identity.id,
      revision: identity.revision,
      native: false,
      statement,
      tags: ["观察"],
      evidenceLevel: evidenceStatus,
      evidenceLevels: [evidenceStatus],
      evidenceStatus,
      conditions,
      exceptions,
      answersGap: inferGapKinds(statement, []),
      answersGapSource: "inferred",
      entities: [],
      relations: [],
      requires: [],
      sourceUri: uri,
      scopeUri,
      docRevision,
      span: { start: spanStart, end: spanEnd },
      negation: detectNegation(statement),
      hedge: detectHedge(statement),
      fetchedAt: Date.now()
    });
  }
  return out;
}
