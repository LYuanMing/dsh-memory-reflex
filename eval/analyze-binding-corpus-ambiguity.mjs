#!/usr/bin/env node
// Audit whether the E3 corpus pool leaves a single-key question underdetermined.
// Reads the frozen binding cases and the corpus-pool run; writes a JSON report.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";

const ROOT = resolve(new URL("..", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));
const CASES = process.env.BINDING_CASES || resolve(ROOT, "eval/binding-cases.json");
const RESULT = process.env.BINDING_RESULT || resolve(ROOT, "eval/results/binding-end-to-end.json");
const OUT = process.env.BINDING_AMBIGUITY_OUT || resolve(ROOT, "eval/results/binding-corpus-ambiguity.json");

const FACT_RE = /^(.+?)\s*的\s*([A-Za-z_][\w.-]*)\s*(?:为|是|=|：|:)\s*(-?\d+(?:\.\d+)?)/;

function keyOf(fact) {
  const match = FACT_RE.exec(fact?.statement || "");
  if (!match) return null;
  return { owner: match[1].trim(), attribute: match[2], value: Number(match[3]) };
}

const cases = JSON.parse(readFileSync(CASES, "utf8"));
const run = JSON.parse(readFileSync(RESULT, "utf8"));
const facts = new Map();
for (const item of cases.items) for (const fact of item.facts) facts.set(fact.id, fact);

const byKey = new Map();
for (const fact of facts.values()) {
  const key = keyOf(fact);
  if (!key) continue;
  const id = key.owner + "|" + key.attribute.toLowerCase();
  if (!byKey.has(id)) byKey.set(id, new Set());
  byKey.get(id).add(key.value);
}

const rows = [];
for (const row of run.rows) {
  const expected = row.expectedFactIds.map((id) => facts.get(id)).find(Boolean);
  const key = keyOf(expected);
  if (!key) continue;
  const id = key.owner + "|" + key.attribute.toLowerCase();
  const values = [...(byKey.get(id) || new Set([key.value]))].sort((a, b) => a - b);
  const selected = (row.selected || []).map((factId) => facts.get(factId)).filter(Boolean);
  let outcome = "none";
  if (row.expectedHit) outcome = "expected";
  else if (selected.some((fact) => {
    const other = keyOf(fact);
    return other && other.owner === key.owner
      && other.attribute.toLowerCase() === key.attribute.toLowerCase()
      && other.value !== key.value;
  })) outcome = "same_key_other_value";
  else if (selected.length) outcome = "other_fact";
  rows.push({
    id: row.id,
    category: row.category,
    question: row.question,
    key: { owner: key.owner, attribute: key.attribute },
    expectedValue: key.value,
    values,
    ambiguous: values.length > 1,
    outcome,
    selected: selected.map((fact) => fact.statement),
    expected: expected.statement,
    valueConflictAnnotated: Boolean(row.valueConflictAnnotated),
  });
}

const byCategory = {};
for (const row of rows) {
  const bucket = byCategory[row.category] ||= {
    cases: 0, ambiguous: 0, unique: 0, expected: 0, sameKeyOtherValue: 0, other: 0, none: 0,
  };
  bucket.cases += 1;
  bucket[row.ambiguous ? "ambiguous" : "unique"] += 1;
  if (row.outcome === "expected") bucket.expected += 1;
  else if (row.outcome === "same_key_other_value") bucket.sameKeyOtherValue += 1;
  else if (row.outcome === "other_fact") bucket.other += 1;
  else bucket.none += 1;
}

const ambiguous = rows.filter((row) => row.ambiguous);
const unique = rows.filter((row) => !row.ambiguous);
const report = {
  schemaVersion: 1,
  kind: "binding-corpus-ambiguity-audit",
  generatedAt: new Date().toISOString(),
  labelSource: "assistant_curated",
  method: "Parse single-key facts matching 'X 的 Y 为 Z'; group by owner+attribute across the 138-fact corpus; a key with more than one value makes the expected fact underdetermined.",
  summary: {
    auditedCases: rows.length,
    ambiguous: ambiguous.length,
    unique: unique.length,
    ambiguousExpected: ambiguous.filter((row) => row.outcome === "expected").length,
    ambiguousSameKeyOtherValue: ambiguous.filter((row) => row.outcome === "same_key_other_value").length,
    ambiguousOther: ambiguous.filter((row) => !["expected", "same_key_other_value"].includes(row.outcome)).length,
    uniqueExpected: unique.filter((row) => row.outcome === "expected").length,
    uniqueOther: unique.filter((row) => row.outcome !== "expected").length,
    strictCorrectAll: run.summary.correct,
    strictCases: run.summary.cases,
    corpusStrictLabelValid: false,
  },
  byCategory,
  rows,
  samples: ambiguous.slice(0, 8),
  limitations: [
    "Only 19 of 78 cases have a single-key fact that the strict regex can parse; multi-key and prose facts are not audited here.",
    "The corpus was built by merging 78 item pools; this audit explains those 8 collisions, not every one of the 46 distractor hits.",
    "A same-key different-value selection is not automatically correct: it must carry a conflict annotation or abstain.",
    "Labels are assistant_curated; this is a post-hoc audit, not a human or blind review.",
  ],
};
mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify(report.summary, null, 1));
