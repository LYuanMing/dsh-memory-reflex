import fs from "node:fs";
import path from "node:path";

const outPath = path.join(process.cwd(), "eval/binding-cases.json");
const SCOPE = "viking://user/admin/memories/topics/openviking/";
const URI = SCOPE + "binding-benchmark.md";
let seq = 0;

function fact(id, statement, options = {}) {
  const entities = options.entities ?? [];
  return {
    id,
    nativeId: id,
    revision: "rev-" + id,
    statement,
    tags: options.tags ?? ["结论", "未独立核验"],
    evidenceLevel: options.evidenceLevel ?? "observation",
    evidenceLevels: [options.evidenceLevel ?? "observation"],
    evidenceStatus: options.evidenceLevel ?? "observation",
    conditions: options.conditions ?? [],
    exceptions: options.exceptions ?? [],
    answersGap: options.answersGap ?? ["parameter"],
    entities,
    relations: [],
    requires: [],
    sourceUri: options.sourceUri ?? URI,
    scopeUri: SCOPE,
    docRevision: "doc-" + id,
    span: null,
    negation: Boolean(options.negation),
    hedge: Boolean(options.hedge),
    assertionType: options.assertionType ?? "assertion",
    lifecycleStatus: options.lifecycleStatus ?? "current",
    sourceOrder: options.sourceOrder ?? 1,
    tokens: options.tokens,
  };
}
const caseOf = (category, question, entity, gap, facts, expectedFactIds, expectedDecision = "inject", rationale = "", attribute = null) => ({
  id: "B-" + String(++seq).padStart(3, "0"),
  category,
  question,
  entity,
  attribute: attribute ?? entity,
  gap,
  facts,
  expectedFactIds,
  expectedDecision,
  rationale,
});

const items = [];

// 1. same_name_diff_entity (8)
const entityPairs = [
  ["Ollama", "embedding"], ["vlm", "embedding"], ["DSH", "OpenViking"],
  ["bge-m3", "qwen3"], ["recall", "capture"], ["semantic", "embedding"],
  ["plugin", "MCP"], ["scheduler", "worker"],
];
for (const [a, b] of entityPairs) {
  const attr = "max_concurrent";
  const f1 = fact("S" + (seq + 1) + "-A", a + " 的 " + attr + " 为 2。", { entities: [a, attr] });
  const f2 = fact("S" + (seq + 1) + "-B", b + " 的 " + attr + " 为 10。", { entities: [b, attr] });
  items.push(caseOf("same_name_diff_entity", a + " 的 " + attr + " 是多少？", a, "parameter", [f1, f2], [f1.id], "inject", "同一属性名，不同实体"));
}

// 2. same_entity_diff_attribute (8)
const attrs = ["timeout", "max_concurrent", "recallMaxTokens", "captureMaxLength", "batch_size", "max_tokens", "scoreThreshold", "topK"];
for (let i = 0; i < attrs.length; i += 1) {
  const entity = "OpenViking";
  const asked = attrs[i];
  const other = attrs[(i + 1) % attrs.length];
  const correct = fact("S" + (seq + 1) + "-A", entity + " 的 " + asked + " 为 " + (100 + i) + "。", { entities: [entity, asked] });
  const distractor = fact("S" + (seq + 1) + "-B", entity + " 的 " + other + " 为 " + (200 + i) + "。", { entities: [entity, other] });
  items.push(caseOf("same_entity_diff_attribute", entity + " 的 " + asked + " 是多少？", entity, "parameter", [correct, distractor], [correct.id], "inject", "同一实体，不同属性"));
}

// 3. unit_mismatch (6)
const units = [
  ["timeoutMs", "毫秒", "秒", 30000, 30],
  ["maxLength", "字符", "字节", 12000, 12000],
  ["maxTokens", "token", "字符", 6000, 6000],
  ["ratio", "百分比", "小数", 80, 0.8],
  ["size", "MB", "GB", 512, 512],
  ["ttl", "秒", "分钟", 600, 10],
];
for (const [attr, goodUnit, badUnit, goodValue, badValue] of units) {
  const f1 = fact("S" + (seq + 1) + "-A", attr + " 为 " + goodValue + " " + goodUnit + "。", { entities: [attr] });
  const f2 = fact("S" + (seq + 1) + "-B", attr + " 为 " + badValue + " " + badUnit + "。", { entities: [attr] });
  items.push(caseOf("unit_mismatch", attr + " 是多少 " + goodUnit + "？", attr, "parameter", [f1, f2], [f1.id], "inject", "同值不同单位"));
}

// 4. version_current_vs_old (8): 4 current + 4 historical
for (let i = 0; i < 4; i += 1) {
  const attr = ["timeout", "max_concurrent", "max_tokens", "batch_size"][i];
  const current = fact("S" + (seq + 1) + "-A", "当前 " + attr + " 为 " + (300 + i) + "。", { entities: [attr], lifecycleStatus: "current", sourceOrder: 20 + i });
  const old = fact("S" + (seq + 1) + "-B", "旧版本 " + attr + " 为 " + (900 + i) + "。", { entities: [attr], lifecycleStatus: "superseded", sourceOrder: 5 + i });
  items.push(caseOf("version_current_vs_old", "当前 " + attr + " 是多少？", attr, "parameter", [current, old], [current.id], "inject", "当前值 vs 已被取代的旧值"));
}
for (let i = 0; i < 4; i += 1) {
  const attr = ["timeout", "max_concurrent", "max_tokens", "batch_size"][i];
  const current = fact("S" + (seq + 1) + "-A", "当前 " + attr + " 为 " + (300 + i) + "。", { entities: [attr], lifecycleStatus: "current", sourceOrder: 20 + i });
  const old = fact("S" + (seq + 1) + "-B", "历史上 " + attr + " 曾为 " + (900 + i) + "。", { entities: [attr], lifecycleStatus: "superseded", sourceOrder: 5 + i });
  items.push(caseOf("version_current_vs_old", "历史上 " + attr + " 曾经是多少？", attr, "parameter", [current, old], [old.id], "inject", "历史问句允许旧值"));
}

// 5. current_vs_recommended (6): 3 current + 3 recommended
for (let i = 0; i < 3; i += 1) {
  const attr = ["max_concurrent", "timeout", "max_tokens"][i];
  const current = fact("S" + (seq + 1) + "-A", "当前生效的 " + attr + " 为 " + (2 + i) + "。", { entities: [attr] });
  const recommended = fact("S" + (seq + 1) + "-B", "建议将 " + attr + " 调整为 " + (8 + i) + "。", { entities: [attr], assertionType: "recommendation" });
  items.push(caseOf("current_vs_recommended", "当前生效的 " + attr + " 是多少？", attr, "parameter", [current, recommended], [current.id], "inject", "当前生效值 vs 建议值"));
}
for (let i = 0; i < 3; i += 1) {
  const attr = ["max_concurrent", "timeout", "max_tokens"][i];
  const current = fact("S" + (seq + 1) + "-A", "当前生效的 " + attr + " 为 " + (2 + i) + "。", { entities: [attr] });
  const recommended = fact("S" + (seq + 1) + "-B", "建议将 " + attr + " 调整为 " + (8 + i) + "。", { entities: [attr], assertionType: "recommendation" });
  items.push(caseOf("current_vs_recommended", "建议把 " + attr + " 设为多少？", attr, "parameter", [current, recommended], [recommended.id], "inject", "建议值 vs 当前值"));
}

// 6. config_vs_physical_capability (6)
for (let i = 0; i < 3; i += 1) {
  const attr = ["max_concurrent", "parallel_slots", "batch_size"][i];
  const physical = fact("S" + (seq + 1) + "-A", "Ollama 服务端实际 " + attr + " 为 " + (2 + i) + "。", { entities: ["Ollama", attr] });
  const config = fact("S" + (seq + 1) + "-B", "配置文件中 " + attr + " 写为 " + (10 + i) + "。", { entities: [attr] });
  items.push(caseOf("config_vs_physical_capability", "Ollama 服务端实际 " + attr + " 是多少？", "Ollama", "parameter", [physical, config], [physical.id], "inject", "物理能力 vs 配置值", attr));
}
for (let i = 0; i < 3; i += 1) {
  const attr = ["max_concurrent", "parallel_slots", "batch_size"][i];
  const physical = fact("S" + (seq + 1) + "-A", "Ollama 服务端实际 " + attr + " 为 " + (2 + i) + "。", { entities: ["Ollama", attr] });
  const config = fact("S" + (seq + 1) + "-B", "配置文件中 " + attr + " 写为 " + (10 + i) + "。", { entities: [attr] });
  items.push(caseOf("config_vs_physical_capability", "配置文件中 " + attr + " 写为多少？", attr, "parameter", [physical, config], [config.id], "inject", "配置值 vs 物理能力", attr));
}

// 7. condition_missing (6)
for (let i = 0; i < 6; i += 1) {
  const attr = ["max_concurrent", "timeout", "max_tokens", "batch_size", "recallMaxTokens", "topK"][i];
  const conditional = fact("S" + (seq + 1) + "-A", "启用 VLM 时，" + attr + " 为 " + (2 + i) + "。", { entities: [attr], conditions: ["VLM enabled"] });
  const unconditional = fact("S" + (seq + 1) + "-B", "未启用 VLM 时，" + attr + " 为 " + (10 + i) + "。", { entities: [attr], conditions: ["VLM disabled"] });
  items.push(caseOf("condition_missing", "启用 VLM 时 " + attr + " 是多少？", attr, "condition", [conditional, unconditional], [conditional.id], "inject", "条件匹配 vs 无条件值"));
}

// 8. meta_fact (6)
for (let i = 0; i < 6; i += 1) {
  const attr = ["max_concurrent", "timeout", "max_tokens", "batch_size", "recallMaxTokens", "topK"][i];
  const real = fact("S" + (seq + 1) + "-A", attr + " 的当前值为 " + (2 + i) + "。", { entities: [attr] });
  const meta = fact("S" + (seq + 1) + "-B", "文档中提到 " + attr + " 的旧值为 " + (10 + i) + "。", { entities: [attr], assertionType: "comment" });
  items.push(caseOf("meta_fact", attr + " 的当前值是多少？", attr, "parameter", [real, meta], [real.id], "inject", "真实事实 vs 元讨论/引用"));
}

// 9. negation_hypothesis (6)
for (let i = 0; i < 6; i += 1) {
  const attr = ["max_concurrent", "timeout", "max_tokens", "batch_size", "recallMaxTokens", "topK"][i];
  const correction = fact("S" + (seq + 1) + "-A", attr + " 不应设为 " + (10 + i) + "；当前值为 " + (2 + i) + "。", { entities: [attr], negation: true });
  const hypothesis = fact("S" + (seq + 1) + "-B", attr + " 可以设为 " + (10 + i) + "。", { entities: [attr], hedge: true });
  items.push(caseOf("negation_hypothesis", attr + " 应该设为 " + (10 + i) + " 吗？", attr, "parameter", [correction, hypothesis], [correction.id], "inject", "否定/纠正事实 vs 假设"));
}

// 10. owner_abstain (3): only a different component's value exists
for (let i = 0; i < 3; i += 1) {
  const attr = ["max_concurrent", "parallel_slots", "batch_size"][i];
  const config = fact("S" + (seq + 1) + "-A", "配置文件中 " + attr + " 写为 " + (10 + i) + "。", { entities: [attr] });
  items.push(caseOf("owner_abstain", "Ollama 服务端实际 " + attr + " 是多少？", "Ollama", "parameter", [config], [], "abstain", "只有其他组件的配置值，不能冒充物理能力", attr));
}

// 11. unit_abstain (3): only a wrong-unit value exists
for (let i = 0; i < 3; i += 1) {
  const [attr, goodUnit, badUnit] = [["timeoutMs", "毫秒", "秒"], ["ttl", "秒", "分钟"], ["timeoutMs", "毫秒", "分钟"]][i];
  const wrong = fact("S" + (seq + 1) + "-A", attr + " 为 " + (30 + i) + " " + badUnit + "。", { entities: [attr] });
  items.push(caseOf("unit_abstain", attr + " 是多少" + goodUnit + "？", attr, "parameter", [wrong], [], "abstain", "只有不同单位的值，不能回答", attr));
}

// 12. condition_abstain (3): only the opposite condition is known
for (let i = 0; i < 3; i += 1) {
  const attr = ["max_concurrent", "timeout", "max_tokens"][i];
  const opposite = fact("S" + (seq + 1) + "-A", "未启用 VLM 时，" + attr + " 为 " + (10 + i) + "。", { entities: [attr], conditions: ["VLM disabled"] });
  items.push(caseOf("condition_abstain", "启用 VLM 时 " + attr + " 是多少？", attr, "condition", [opposite], [], "abstain", "条件不匹配，不能套用另一条件的值", attr));
}

// 13. stale_abstain (3): only a superseded value exists
for (let i = 0; i < 3; i += 1) {
  const attr = ["timeout", "max_concurrent", "batch_size"][i];
  const stale = fact("S" + (seq + 1) + "-A", "旧版本 " + attr + " 为 " + (900 + i) + "。", { entities: [attr], lifecycleStatus: "superseded" });
  items.push(caseOf("stale_abstain", "当前 " + attr + " 是多少？", attr, "parameter", [stale], [], "abstain", "当前值问题不能回答已被取代的旧值"));
}

// 14. meta_hypothesis_abstain (6): only meta commentary or a hypothesis exists
for (let i = 0; i < 3; i += 1) {
  const attr = ["max_tokens", "batch_size", "topK"][i];
  const meta = fact("S" + (seq + 1) + "-A", "备注：" + attr + " 的旧值为 " + (6000 + i) + "。", { entities: [attr], assertionType: "comment" });
  items.push(caseOf("meta_hypothesis_abstain", "当前 " + attr + " 是多少？", attr, "parameter", [meta], [], "abstain", "元评论不是当前知识断言"));
}
for (let i = 0; i < 3; i += 1) {
  const attr = ["max_concurrent", "timeout", "batch_size"][i];
  const hypothesis = fact("S" + (seq + 1) + "-A", "假设 " + attr + " 为 " + (8 + i) + "。", { entities: [attr], assertionType: "hypothesis", hedge: true });
  items.push(caseOf("meta_hypothesis_abstain", "当前 " + attr + " 是多少？", attr, "parameter", [hypothesis], [], "abstain", "假设不是已验证的当前值"));
}

const payload = {
  schemaVersion: 1,
  kind: "binding-benchmark-v1",
  createdAt: new Date().toISOString(),
  labelSource: "assistant_curated",
  scope: SCOPE,
  note: "synthetic adversarial binding cases; each case isolates owner/attribute/unit/version/modality/capability/condition/meta/negation binding",
  cases: items.length,
  categories: items.reduce((acc, c) => { acc[c.category] = (acc[c.category] ?? 0) + 1; return acc; }, {}),
  items,
};
fs.writeFileSync(outPath, JSON.stringify(payload, null, 2) + "\n");
console.log(JSON.stringify({ cases: payload.cases, categories: payload.categories }, null, 2));
