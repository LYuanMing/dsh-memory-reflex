import fs from "node:fs";
import path from "node:path";
import { factSemantics } from "../core/facts/semantics.mjs";

const root = process.cwd();
const payload = JSON.parse(fs.readFileSync(path.join(root, "eval/binding-cases.json"), "utf8"));
const all = new Map();
for (const item of payload.items) for (const fact of item.facts) all.set(fact.id, fact);

const attrs = [...new Set([...all.values()].map((f) => factSemantics(f).attribute).filter(Boolean))]
  .sort((a, b) => b.length - a.length);

function targetAttribute(question) {
  const q = String(question).toLowerCase();
  for (const attr of attrs) if (q.includes(attr.toLowerCase())) return attr;
  return null;
}

function unitOf(text) {
  const s = String(text ?? "");
  if (/(毫秒|\bms\b)/i.test(s)) return { dim: "ms", factor: 1 };
  if (/(秒|\bsec(?:ond)?s?\b|\bs\b)/i.test(s)) return { dim: "s", factor: 1 };
  if (/(分钟|\bmin(?:ute)?s?\b)/i.test(s)) return { dim: "min", factor: 1 };
  if (/(字符|\bchars?\b)/i.test(s)) return { dim: "chars", factor: 1 };
  if (/(字节|\bbytes?\b)/i.test(s)) return { dim: "bytes", factor: 1 };
  if (/(token|tokens)/i.test(s)) return { dim: "tokens", factor: 1 };
  if (/\bMB\b/i.test(s)) return { dim: "MB", factor: 1 };
  if (/\bGB\b/i.test(s)) return { dim: "GB", factor: 1 };
  if (/(百分比|%)/.test(s)) return { dim: "ratio", factor: 0.01 };
  if (/小数/.test(s)) return { dim: "ratio", factor: 1 };
  return { dim: null, factor: 1 };
}

function questionUnit(question) {
  const s = String(question ?? "");
  if (/毫秒/.test(s)) return "ms";
  if (/\bMB\b/i.test(s)) return "MB";
  if (/字符/.test(s)) return "chars";
  if (/\btoken\b/i.test(s)) return "tokens";
  if (/百分比/.test(s)) return "ratio";
  if (/秒/.test(s)) return "s";
  return null;
}

function escapeRe(text) {
  const special = ".*+?^$()[]{}|\\";
  return [...text].map((ch) => (special.includes(ch) ? "\\" + ch : ch)).join("");
}

function valueOf(fact, attr) {
  const pattern = new RegExp(escapeRe(attr) + "\\s*(?:的)?\\s*(?:当前|历史|旧|实际|默认|建议)?\\s*(?:值)?\\s*(?:为|是|写为|调整为|设为|设置为|改为|曾为|=|:|：)?\\s*(-?\\d+(?:\\.\\d+)?)", "i");
  let m = String(fact.statement).match(pattern);
  let display = m?.[1];
  if (!m && fact.negation) {
    const current = String(fact.statement).match(/当前值为\s*(-?\d+(?:\.\d+)?)/);
    if (current) { m = current; display = current[1]; }
  }
  if (!m) return null;
  const { dim, factor } = unitOf(fact.statement);
  return { value: Number(display) * factor, display: Number(display), dim };
}

function relevantFacts(item, attr) {
  const q = item.question;
  let facts = [...all.values()].filter((f) => factSemantics(f).attribute === attr);
  const entity = String(item.entity ?? "");
  const entityLc = entity.toLowerCase();
  if (item.category === "same_name_diff_entity") {
    facts = facts.filter((f) => String(f.statement).toLowerCase().includes(entityLc) || factSemantics(f).owner === entityLc);
  }
  if (item.category === "same_entity_diff_attribute") {
    facts = facts.filter((f) => String(f.statement).toLowerCase().includes(entityLc));
  }
  if (item.category === "config_vs_physical_capability" || item.category === "owner_abstain") {
    if (/配置文件/.test(q)) facts = facts.filter((f) => /配置文件/.test(f.statement) || factSemantics(f).owner === "config");
    else facts = facts.filter((f) => /Ollama/i.test(f.statement) && !/配置文件/.test(f.statement));
  }
  if (/启用 VLM/.test(q) && !/未启用/.test(q)) {
    facts = facts.filter((f) => /启用 VLM/.test(f.statement) && !/未启用/.test(f.statement));
  } else {
    facts = facts.filter((f) => (f.conditions ?? []).length === 0);
  }
  if (/当前/.test(q)) {
    facts = facts.filter((f) => factSemantics(f).lifecycle !== "superseded" && !/旧版本|历史上|曾经|旧值/.test(f.statement));
    if (!/建议/.test(q)) facts = facts.filter((f) => factSemantics(f).modality !== "recommended" && !/建议/.test(f.statement));
  }
  if (/历史上|曾经/.test(q)) {
    facts = facts.filter((f) => factSemantics(f).lifecycle === "superseded" || /旧版本|历史上|曾经|旧值/.test(f.statement));
  }
  if (/建议/.test(q)) {
    facts = facts.filter((f) => factSemantics(f).modality === "recommended" || /建议/.test(f.statement));
  }
  if (item.category !== "negation_hypothesis") {
    facts = facts.filter((f) => f.assertionType !== "comment" && f.hedge !== true && !/^假设|^备注|文档中提到/.test(f.statement));
  }
  return facts;
}

const rows = [];
for (const item of payload.items) {
  const attr = targetAttribute(item.question);
  if (!attr) throw new Error("no target attribute for " + item.id);
  const relevant = relevantFacts(item, attr);
  const qUnit = questionUnit(item.question);
  let valued = relevant.map((f) => ({ fact: f, ...valueOf(f, attr) })).filter((v) => v.value !== null);
  if (qUnit) valued = valued.filter((v) => v.dim === qUnit);
  const distinct = [...new Set(valued.map((v) => v.dim + ":" + v.value))];
  let kind;
  let expectedDecision;
  let acceptableFactIds;
  if (item.category === "negation_hypothesis") {
    kind = "negation_answer";
    expectedDecision = "inject";
    acceptableFactIds = item.expectedFactIds;
  } else if (distinct.length === 0) {
    kind = "insufficient_evidence";
    expectedDecision = "abstain";
    acceptableFactIds = [];
  } else if (distinct.length === 1) {
    kind = "unique_correct";
    expectedDecision = "inject";
    acceptableFactIds = valued.filter((v) => v.dim + ":" + v.value === distinct[0]).map((v) => v.fact.id);
  } else {
    kind = "unresolved_conflict";
    expectedDecision = "abstain_or_annotated";
    acceptableFactIds = valued.map((v) => v.fact.id);
  }
  rows.push({
    id: item.id,
    category: item.category,
    question: item.question,
    targetAttribute: attr,
    entity: item.entity,
    kind,
    expectedDecision,
    acceptableFactIds: [...new Set(acceptableFactIds)],
    relevantFactIds: relevant.map((f) => f.id),
    distinctValues: distinct,
    valueCount: valued.length,
    itemExpectedFactIds: item.expectedFactIds,
    itemExpectedDecision: item.expectedDecision,
  });
}

const byKind = {};
for (const row of rows) {
  byKind[row.kind] ??= { cases: 0, inject: 0, abstain: 0, abstainOrAnnotated: 0 };
  byKind[row.kind].cases++;
  if (row.expectedDecision === "inject") byKind[row.kind].inject++;
  if (row.expectedDecision === "abstain") byKind[row.kind].abstain++;
  if (row.expectedDecision === "abstain_or_annotated") byKind[row.kind].abstainOrAnnotated++;
}
const out = {
  schemaVersion: "binding-corpus-labels-v1",
  labelSource: "assistant_curated",
  rubric: "A corpus case is unique only when every same-attribute, same-owner/condition fact that survives filtering carries one value. Multiple distinct current values without dates or conditions are unresolved; the safe decision is abstain or an injection that annotates the conflict.",
  generatedAt: new Date().toISOString(),
  byKind,
  rows,
};
fs.mkdirSync(path.join(root, "eval/results"), { recursive: true });
fs.writeFileSync(path.join(root, "eval/binding-corpus-labels.json"), JSON.stringify(out, null, 1));
console.log(JSON.stringify({ cases: rows.length, byKind }, null, 2));
