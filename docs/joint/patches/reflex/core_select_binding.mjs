import { normalizeSpace } from "../util/text.mjs";
import { attributeTokens, bindingValues, primaryEntity } from "./grounding.mjs";
import { desiredModality, factSemantics, needSemantics, ownerRelation } from "../facts/semantics.mjs";

const QUALIFIER_STOP = new Set([
  "max", "min", "maximum", "minimum", "many", "much", "what", "which", "how",
  "the", "and", "for", "with", "default", "value", "current", "concurrent",
  "timeout", "request", "requests", "second", "seconds", "token", "tokens",
  "limit", "configured", "setting", "settings", "should", "would", "could"
]);

function words(text) {
  return [...String(text ?? "").matchAll(/[A-Za-z][A-Za-z0-9_.-]{2,}/g)].map((m) => m[0].toLowerCase());
}

export function questionQualifiers(need) {
  const focus = primaryEntity(need)?.toLowerCase() ?? "";
  const attrWords = new Set(attributeTokens(need).flatMap((t) => words(t)).filter(Boolean));
  const seen = new Set();
  const out = [];
  for (const w of words(need?.question)) {
    if (w.length < 3 || QUALIFIER_STOP.has(w) || w === focus || attrWords.has(w) || seen.has(w)) continue;
    seen.add(w);
    out.push(w);
  }
  return out;
}

function clauses(text) {
  // Qualifier binding is sentence-level: a comma often separates a label from
  // its value ("embedding 仍为本地 bge-m3-8k，max_concurrent=2"), so splitting on
  // commas would lose the owner. Semicolons still mark separate statements.
  return String(text ?? "").split(/[；;。\n]/).map((s) => s.trim()).filter(Boolean);
}

function qualifierInSameClause(need, fact) {
  const quals = questionQualifiers(need);
  if (!quals.length) return 0;
  const focus = primaryEntity(need);
  let hit = 0;
  for (const q of quals) {
    const matched = clauses(fact?.statement).some((c) => {
      const lower = c.toLowerCase();
      return lower.includes(q) && (!focus || lower.includes(String(focus).toLowerCase()));
    });
    if (matched) hit += 1;
  }
  return hit / quals.length;
}

function attributeKeyCount(statement) {
  const keys = new Set();
  const re = /([A-Za-z_][A-Za-z0-9_.-]{2,})\s*(?:\/[\p{L}][\p{L}0-9_]*)?\s*(?:=|:|：)/gu;
  for (const m of String(statement ?? "").matchAll(re)) keys.add(m[1].toLowerCase());
  return keys.size;
}

/**
 * How directly a fact binds the need's requested attribute. This is a
 * deterministic tie-breaker, not a hard gate: grounding still decides whether
 * the fact is usable. It fixes cases where a short multi-attribute fact
 * outranked a single-attribute fact solely because it was cheaper.
 */
export function assessBinding({ need, fact }) {
  const statement = normalizeSpace(fact?.statement ?? "");
  const focus = primaryEntity(need);
  const qualifier = qualifierInSameClause(need, fact);
  const keys = attributeKeyCount(statement);
  const atomicity = 1 / (1 + 0.7 * Math.max(0, keys - 1));
  const direct = focus && bindingValues(statement, focus).length > 0 ? 1 : 0;
  const focusIdx = focus ? statement.toLowerCase().indexOf(String(focus).toLowerCase()) : -1;
  const update = focusIdx >= 0 && /(→|->|改为|调整为|降到|提高到|更新为|降为|升为)/.test(statement.slice(Math.max(0, focusIdx - 40), focusIdx + 80)) ? 1 : 0;
  const idx = focus ? statement.toLowerCase().indexOf(String(focus).toLowerCase()) : -1;
  // A value buried in a long log/report is less direct than one whose subject is
  // the requested attribute. This is a tie-breaker only; grounding still gates.
  const salience = idx < 0 ? 0 : idx <= 20 ? 1 : Math.max(0.1, 1 - (idx - 20) / 120);
  // D-100: when the question names a component, a fact owned by that component
  // must outrank a generic fact with the same attribute and value. Unknown
  // ownership is neutral, not a match.
  const needSem = needSemantics(need);
  const factSem = factSemantics(fact);
  const owner = ownerRelation(needSem, factSem);
  const ownerMatch = owner.status === "match" ? 1 : 0;
  const wantedModality = desiredModality(need);
  const modalityMatch = wantedModality && (factSem.modality === "recommended" || factSem.modality === "decided") ? 1 : 0;
  const historicalQuestion = /历史|以前|曾经|过去|旧版本|当时的|最初|原来|旧值|沿革|演变/.test(String(need?.question ?? ""));
  const historicalFact = ["historical", "superseded", "outdated", "retired", "expired"].includes(String(factSem.lifecycle ?? "unknown"));
  const lifecycleMatch = historicalQuestion && historicalFact ? 1 : 0;
  const currentUse = factSem.currentUse === true ? 1 : 0;
  const score = 0.3 * atomicity + 0.2 * direct + 0.15 * salience + 0.1 * qualifier + 0.15 * ownerMatch + 0.15 * update;
  return {
    score: Number(score.toFixed(6)),
    qualifier: Number(qualifier.toFixed(3)),
    atomicity: Number(atomicity.toFixed(3)),
    direct,
    salience: Number(salience.toFixed(3)),
    update,
    keys,
    ownerStatus: owner.status,
    ownerMatch,
    lifecycleMatch,
    currentUse,
    modality: factSem.modality,
    modalityMatch
  };
}

function containsFocus(statement, focus) {
  return String(statement ?? "").toLowerCase().includes(String(focus ?? "").toLowerCase());
}
