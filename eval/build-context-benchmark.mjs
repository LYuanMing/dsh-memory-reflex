
import fs from "node:fs";
import path from "node:path";

const outPath = path.join(process.cwd(), "eval/context-benchmark-cases.json");
const SCOPE = "viking://user/admin/memories/topics/openviking/";
const URI = SCOPE + "context-benchmark.md";
const attrs = ["max_concurrent", "timeout", "max_tokens", "batch_size", "topK", "scoreThreshold", "recallMaxTokens", "captureMaxLength", "ttl", "retry"];
const values = [2, 300, 6000, 25, 5, 0.45, 6000, 50000, 600, 2];
let seq = 0;
const cases = [];

function fact(id, statement, extra = {}) {
  return {
    id, nativeId: id, revision: "rev-" + id, statement,
    tags: extra.tags ?? ["结论", "未独立核验"],
    evidenceLevel: extra.evidenceLevel ?? "observation",
    evidenceLevels: [extra.evidenceLevel ?? "observation"],
    evidenceStatus: extra.evidenceLevel ?? "observation",
    conditions: extra.conditions ?? [], exceptions: [],
    answersGap: ["parameter"],
    entities: extra.entities ?? [],
    relations: [], requires: [],
    sourceUri: URI, scopeUri: SCOPE, docRevision: "doc-" + id,
    span: null, negation: false, hedge: false,
    assertionType: extra.assertionType ?? "assertion",
    lifecycleStatus: extra.lifecycleStatus ?? "current",
    sourceOrder: 1,
  };
}

function msg(id, text) {
  return { id, role: "user", source: { kind: "user" }, content: [{ type: "text", text }] };
}

function visible(text) {
  return { kind: "visible", messages: [msg("m-" + (++seq), text)] };
}
function summary(text) {
  return { kind: "summary", text };
}
function unknownVisibility(text) {
  return { kind: "unknown", text };
}

function add(category, state, expected, question, f, context, note) {
  cases.push({
    id: "C-" + String(cases.length + 1).padStart(3, "0"),
    category, state, expected,
    question,
    fact: f,
    context,
    note,
  });
}

// 1. fully_known: exact echo (5) and semantic paraphrase (5)
for (let i = 0; i < 5; i += 1) {
  const a = attrs[i], v = values[i];
  const statement = "OpenViking 的 " + a + " 为 " + v + "。";
  add("fully_known", "fully_known", "suppress", a + " 是多少？",
    fact("S" + (++seq) + "-F", statement, { entities: ["OpenViking", a] }),
    visible("OpenViking 的 " + a + " 为 " + v + "。"),
    "context 原样包含同一断言");
}
for (let i = 5; i < 10; i += 1) {
  const a = attrs[i], v = values[i];
  const statement = "OpenViking 的 " + a + " 为 " + v + "。";
  const paraphrase = a + " 默认值是 " + v + "。";
  add("fully_known", "fully_known", "suppress", a + " 是多少？",
    fact("S" + (++seq) + "-F", statement, { entities: ["OpenViking", a] }),
    visible(paraphrase),
    "语义等价改写，键与值相同");
}

// 2. partially_known: two attributes in fact, only one visible
for (let i = 0; i < 10; i += 1) {
  const a = attrs[i], v = values[i];
  const b = attrs[(i + 1) % 10], w = values[(i + 1) % 10];
  const statement = "OpenViking 的 " + a + " 为 " + v + "，" + b + " 为 " + w + "。";
  add("partially_known", "partially_known", "inject", a + " 和 " + b + " 分别是多少？",
    fact("S" + (++seq) + "-F", statement, { entities: ["OpenViking", a, b] }),
    visible("OpenViking 的 " + a + " 为 " + v + "。"),
    "事实有两个键，上下文只给了一个");
}

// 3. condition_missing: fact is conditional, context states the value without the condition
for (let i = 0; i < 10; i += 1) {
  const a = attrs[i], v = values[i];
  const statement = "如果启用 VLM，OpenViking 的 " + a + " 为 " + v + "。";
  add("condition_missing", "condition_missing", "inject", "启用 VLM 时 " + a + " 是多少？",
    fact("S" + (++seq) + "-F", statement, { entities: ["OpenViking", a], conditions: ["VLM enabled"] }),
    visible("OpenViking 的 " + a + " 为 " + v + "。"),
    "上下文缺少事实的条件");
}

// 4. evidence_insufficient: unverified fact echoed without evidence marker
for (let i = 0; i < 10; i += 1) {
  const a = attrs[i], v = values[i];
  const statement = "OpenViking 的 " + a + " 为 " + v + "。";
  add("evidence_insufficient", "evidence_insufficient", "inject", a + " 是多少？",
    fact("S" + (++seq) + "-F", statement, { entities: ["OpenViking", a], evidenceLevel: "unverified" }),
    visible("OpenViking 的 " + a + " 为 " + v + "。"),
    "上下文只有无证据标记的复述");
}

// 5. conflicted: same key, different value, no version
for (let i = 0; i < 10; i += 1) {
  const a = attrs[i], v = values[i];
  add("conflicted", "conflicted", "inject", a + " 是多少？",
    fact("S" + (++seq) + "-F", "OpenViking 的 " + a + " 为 " + v + "。", { entities: ["OpenViking", a] }),
    visible("OpenViking 的 " + a + " 为 " + (v + 1) + "。"),
    "同一键两个不同取值");
}

// 6. outdated: 5 correction (context older) + 5 suppression (fact older)
for (let i = 0; i < 5; i += 1) {
  const a = attrs[i], v = values[i];
  add("outdated", "outdated", "inject", a + " 当前是多少？",
    fact("S" + (++seq) + "-F", "OpenViking 的 " + a + " 为 " + (v + 1) + "（v2.0）。", { entities: ["OpenViking", a] }),
    visible("OpenViking 的 " + a + " 为 " + v + "（v1.0）。"),
    "上下文是旧版本，事实是新版本，应更正");
}
for (let i = 5; i < 10; i += 1) {
  const a = attrs[i], v = values[i];
  add("outdated", "outdated", "suppress", a + " 当前是多少？",
    fact("S" + (++seq) + "-F", "OpenViking 的 " + a + " 为 " + v + "（v1.0）。", { entities: ["OpenViking", a] }),
    visible("OpenViking 的 " + a + " 为 " + (v + 1) + "（v2.0）。"),
    "上下文已是新版本，事实是旧版本，应抑制");
}

// 7. visibility_unknown: 5 compaction summary + 5 removed-by-replace
for (let i = 0; i < 5; i += 1) {
  const a = attrs[i], v = values[i];
  add("visibility_unknown", "visibility_unknown", "inject", a + " 是多少？",
    fact("S" + (++seq) + "-F", "OpenViking 的 " + a + " 为 " + v + "。", { entities: ["OpenViking", a] }),
    summary("OpenViking 的 " + a + " 为 " + v + "。"),
    "知识只在压缩摘要里");
}
for (let i = 5; i < 10; i += 1) {
  const a = attrs[i], v = values[i];
  add("visibility_unknown", "visibility_unknown", "inject", a + " 是多少？",
    fact("S" + (++seq) + "-F", "OpenViking 的 " + a + " 为 " + v + "。", { entities: ["OpenViking", a] }),
    unknownVisibility("OpenViking 的 " + a + " 为 " + v + "。"),
    "上下文消息已被压缩替换，可见性未知");
}

// 8. unknown: unrelated visible context
for (let i = 0; i < 10; i += 1) {
  const a = attrs[i], v = values[i];
  add("unknown", "unknown", "inject", a + " 是多少？",
    fact("S" + (++seq) + "-F", "OpenViking 的 " + a + " 为 " + v + "。", { entities: ["OpenViking", a] }),
    visible("今天讨论了 BS21E 的烧录步骤和串口选择。"),
    "上下文与事实无关");
}

const payload = {
  schemaVersion: 1,
  kind: "context-awareness-benchmark-v1",
  createdAt: new Date().toISOString(),
  labelSource: "assistant_curated",
  scope: SCOPE,
  mode: "lexical",
  note: "80 synthetic context-awareness cases, 8 states x 10; expected suppress/inject is about context knowledge, not retrieval",
  cases: cases.length,
  categories: cases.reduce((acc, c) => { acc[c.state] = (acc[c.state] ?? 0) + 1; return acc; }, {}),
  items: cases,
};
fs.writeFileSync(outPath, JSON.stringify(payload, null, 2) + "\n");
console.log(JSON.stringify({ cases: payload.cases, categories: payload.categories }, null, 2));
