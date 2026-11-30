
import fs from "node:fs";
import path from "node:path";

const outPath = path.join(process.cwd(), "eval/memory-gain-cases.json");
const SCOPE = "viking://user/admin/memories/topics/memory-gain-benchmark/";
const URI = SCOPE + "cases.md";
let seq = 0;
const attrs = ["topK", "timeoutMs", "recallMaxTokens", "batch_size", "ttl"];
const values = [5, 3000, 6000, 25, 600];

function fact(id, statement, extra = {}) {
  return {
    id, nativeId: extra.nativeId ?? id, revision: "rev-" + id, uri: URI,
    statement, tags: extra.tags ?? ["结论", "已验证"],
    evidenceLevel: extra.evidenceLevel ?? "verified",
    evidenceLevels: [extra.evidenceLevel ?? "verified"],
    evidenceStatus: extra.evidenceLevel ?? "verified",
    conditions: extra.conditions ?? [], exceptions: [],
    answersGap: extra.answersGap ?? ["parameter"],
    entities: extra.entities ?? [],
    relations: [], requires: [],
    sourceUri: URI, scopeUri: SCOPE, docRevision: "doc-1",
    span: null, negation: false, hedge: false,
    assertionType: extra.assertionType ?? "assertion",
    lifecycleStatus: "current", sourceOrder: extra.sourceOrder ?? 1,
    confidence: extra.confidence ?? 0.9,
  };
}

const cases = [];
function add(category, expected, c) {
  cases.push({ id: "MG-" + String(cases.length + 1).padStart(3, "0"), category, expected, ...c });
}

// A. multi-need dedupe (5): two needs compete for the same fact
for (let i = 0; i < 5; i += 1) {
  const a = attrs[i], v = values[i];
  const f = fact("A" + i, "配置 " + a + " 默认值是 " + v + "。", { entities: [a] });
  add("multi_need_dedupe", { decision: "inject", facts: [f.id], groups: 1 }, {
    needs: [
      { id: "n-a" + i, question: a + " 应设为多少？", entities: [a], gap: "parameter" },
      { id: "n-b" + i, question: a + " 配置是多少？", entities: [a], gap: "parameter" },
    ],
    facts: [f], note: "两个 need 争用同一事实，只能计一次租金",
  });
}

// B. tight budget (5): a group over 600 tokens must be rejected, not truncated
for (let i = 0; i < 5; i += 1) {
  const a = attrs[i], v = values[i];
  const long = "配置 " + a + " 默认值是 " + v + "。" + "补充说明".repeat(240);
  const f = fact("B" + i, long, { entities: [a] });
  add("tight_budget", { decision: "abstain", reason: "over_group_budget" }, {
    needs: [{ id: "n-b" + i, question: a + " 应设为多少？", entities: [a], gap: "parameter" }],
    facts: [f], note: "超过 600 token 的组整组拒绝，不截断语义",
  });
}

// C. known overlap (5): a fully known sibling is removed, the novel fact remains
for (let i = 0; i < 5; i += 1) {
  const a = attrs[i], v = values[i];
  const known = fact("C" + i + "-K", "配置 " + a + " 默认值是 " + v + "。", { entities: [a] });
  const novel = fact("C" + i + "-N", "配置 " + a + " 上限是 " + (v * 2) + "。", { entities: [a] });
  add("known_overlap", { decision: "inject", facts: [novel.id], forbidden: [known.id] }, {
    needs: [{ id: "n-c" + i, question: a + " 的默认值和上限分别是多少？", entities: [a], gap: "parameter" }],
    facts: [known, novel], knownFactIds: [known.id], note: "上下文已含默认值，只补上限",
  });
}

// D. dependency closure (5): a required dependency is injected atomically
for (let i = 0; i < 5; i += 1) {
  const a = attrs[i], v = values[i];
  const dep = fact("D" + i + "-DEP", "调整 " + a + " 前依赖 F002。", { nativeId: "F001", entities: [a], answersGap: ["procedure"] });
  const seed = fact("D" + i + "-SEED", "配置 " + a + " 默认值是 " + v + "，调整前依赖 F002。", { nativeId: "F00" + (i + 3), entities: [a] });
  const base = fact("D" + i + "-BASE", "串口配置使用 COM15。", { nativeId: "F002", entities: ["COM15"], answersGap: ["condition"] });
  add("dependency_closure", { decision: "inject", facts: [seed.id, base.id] }, {
    needs: [{ id: "n-d" + i, question: a + " 应设为多少？", entities: [a], gap: "parameter" }],
    facts: [seed, base], note: "依赖 F002 必须随 seed 一起进入组，组原子",
  });
}

// E. evidence ordering (5): verified fact beats an unverified sibling
for (let i = 0; i < 5; i += 1) {
  const a = attrs[i], v = values[i];
  const verified = fact("E" + i + "-V", "配置 " + a + " 默认值是 " + v + "。", { entities: [a], evidenceLevel: "verified" });
  const weak = fact("E" + i + "-W", "配置 " + a + " 默认值可能是 " + v + "。", { entities: [a], evidenceLevel: "unverified" });
  add("evidence_ordering", { decision: "inject", facts: [verified.id], forbidden: [weak.id] }, {
    needs: [{ id: "n-e" + i, question: a + " 应设为多少？", entities: [a], gap: "parameter" }],
    facts: [verified, weak], note: "证据强度参与组收益排序",
  });
}

// F. empty set (5): no candidates means abstain, never invent facts
for (let i = 0; i < 5; i += 1) {
  const a = attrs[i];
  add("empty_set", { decision: "abstain", reason: "no_candidates" }, {
    needs: [{ id: "n-f" + i, question: a + " 应设为多少？", entities: [a], gap: "parameter" }],
    facts: [], note: "空候选集默认弃权",
  });
}

// G. rent ordering (5): a short fact beats a long fact carrying the same value
for (let i = 0; i < 5; i += 1) {
  const a = attrs[i], v = values[i];
  const short = fact("G" + i + "-S", "配置 " + a + " 默认值是 " + v + "。", { entities: [a] });
  const long = fact("G" + i + "-L", "配置 " + a + " 默认值是 " + v + "。" + "历史背景".repeat(80), { entities: [a] });
  add("rent_ordering", { decision: "inject", facts: [short.id], forbidden: [long.id] }, {
    needs: [{ id: "n-g" + i, question: a + " 应设为多少？", entities: [a], gap: "parameter" }],
    facts: [short, long], note: "同信息量下短事实租金更低，应胜出",
  });
}

// H. known dependency (5): a known dependency is audited but not re-injected
for (let i = 0; i < 5; i += 1) {
  const a = attrs[i], v = values[i];
  const seed = fact("H" + i + "-SEED", "配置 " + a + " 默认值是 " + v + "，调整前依赖 F002。", { nativeId: "F001", entities: [a] });
  const base = fact("H" + i + "-BASE", "串口配置使用 COM15。", { nativeId: "F002", entities: ["COM15"], answersGap: ["condition"] });
  add("known_dependency", { decision: "inject", facts: [seed.id], forbidden: [base.id] }, {
    needs: [{ id: "n-h" + i, question: a + " 应设为多少？", entities: [a], gap: "parameter" }],
    facts: [seed, base], knownFactIds: [base.id], note: "依赖已在上下文，保留审计但不重复注入",
  });
}

const payload = {
  schemaVersion: 1,
  kind: "memory-gain-benchmark-v1",
  createdAt: new Date().toISOString(),
  labelSource: "assistant_curated",
  scope: SCOPE,
  note: "40 synthetic Memory Gain cases: dedupe, atomic budget, known overlap, dependency closure, evidence/rent ordering, empty set, known dependency",
  cases: cases.length,
  categories: cases.reduce((acc, c) => { acc[c.category] = (acc[c.category] ?? 0) + 1; return acc; }, {}),
  items: cases,
};
fs.writeFileSync(outPath, JSON.stringify(payload, null, 2) + "\n");
console.log(JSON.stringify({ cases: payload.cases, categories: payload.categories }, null, 2));
