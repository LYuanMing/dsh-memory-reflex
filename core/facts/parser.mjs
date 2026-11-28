import { splitTags, detectCondition, detectException, detectHedge, detectNegation, normalizeSpace } from "../util/text.mjs";
import { factIdentity } from "./identity.mjs";

const FACT_LINE = /^\s*[-*]\s+(F\d{3,}|X[0-9a-f]{12})\s*[\[【]([^\]】]*)[\]】]\s*(.*)$/;

const TAG_LEVELS = {
  "已验证": "verified",
  "观察": "observation",
  "结论": "conclusion",
  "决策": "decision",
  "配置": "config",
  "假设": "assumption",
  "未验证": "unverified",
  "未独立核验": "unverified",
  "静态代码核对": "static",
  "用户报告": "reported",
  "推断": "inference"
};

export function classifyTags(tagText) {
  const tags = splitTags(tagText);
  const levels = [];
  for (const t of tags) {
    for (const [key, level] of Object.entries(TAG_LEVELS)) {
      if (t.includes(key)) levels.push(level);
    }
  }
  return { tags, evidenceLevel: levels[0] ?? "observation", evidenceLevels: [...new Set(levels)] };
}

const GAP_HINTS = [
  { gap: "version", re: /(版本|v\d+\.\d+|固件|SDK|0\.\d+\.\d+)/i },
  { gap: "parameter", re: /(参数|配置|阈值|端口|串口|波特率|token|上限|值)/i },
  { gap: "procedure", re: /(步骤|先|然后|执行|命令|运行|烧录|安装|启动)/ },
  { gap: "condition", re: /(条件|前提|仅当|如果|只有|适用于)/ },
  { gap: "failure_cause", re: /(失败|错误|报错|异常|超时|不能|不可|原因)/ },
  { gap: "definition", re: /(是指|指的是|定义为|称为|含义)/ },
  { gap: "counterexample", re: /(反例|未验证|未证实|不支持|相反|例外)/ }
];

export function inferGapKinds(statement, tags = []) {
  const text = statement + " " + tags.join(" ");
  return GAP_HINTS.filter((h) => h.re.test(text)).map((h) => h.gap);
}

export function extractEntities(statement) {
  const out = new Set();
  const s = String(statement ?? "");
  for (const m of s.matchAll(/[A-Za-z][A-Za-z0-9_.-]{2,}/g)) out.add(m[0]);
  // Full-width questions marks are common in Chinese prompts; without them
  // "什么是合成消息？" yields no entity and every candidate fails the focus gate.
  for (const m of s.matchAll(/(?:[\u4e00-\u9fff]{2,8})(?=[：:，,。；;、？！?!\s]|$)/g)) {
    // A greedy CJK run swallows the interrogative prefix ("什么是合成消息");
    // strip it so the focus entity is the object the question is about.
    const t = m[0].replace(/^(请|说明|请问|什么是|什么叫|什么|如何|怎么|怎样|为什么|哪些|哪个|哪种|多少|是否)+/, "");
    if (t.length < 2) continue;
    if (!/^(这是|如果|因此|所以|但是|并且|以及|可以|需要|进行|通过|对于|其中|同时)$/.test(t)) out.add(t);
  }
  return [...out].slice(0, 20);
}

/**
 * Parse one topics document (title + F-lines). Tolerant to full-width brackets,
 * missing bullets and continuation lines; returns degraded=true when a document
 * body exists but no fact line was found (the server may have downgraded the
 * detail level to overview).
 */
export function parseTopicsDocument(text, { uri, docRevision, scopeUri, extractionVersion = "extract-v1" } = {}) {
  const source = String(text ?? "");
  const lines = source.split(/\r?\n/);
  const facts = [];
  let current = null;
  let title = "";
  for (const line of lines) {
    if (!title && /^#\s+/.test(line)) title = line.replace(/^#\s+/, "").trim();
    const m = line.match(FACT_LINE);
    if (m) {
      if (current) facts.push(current);
      const [, nativeId, tagText, body] = m;
      const { tags, evidenceLevel, evidenceLevels } = classifyTags(tagText);
      current = {
        nativeId,
        statement: normalizeSpace(body),
        tags,
        evidenceLevel,
        evidenceLevels,
        continuation: []
      };
      continue;
    }
    if (current && /^\s{2,}\S/.test(line)) current.continuation.push(line.trim());
  }
  if (current) facts.push(current);

  return {
    uri,
    title,
    degraded: facts.length === 0 && source.trim().length > 0,
    facts: facts.map((f) => finalizeFact(f, { uri, docRevision, scopeUri, extractionVersion }))
  };
}

function finalizeFact(f, meta) {
  const statement = normalizeSpace([f.statement, ...f.continuation].join(" "));
  const conditions = [];
  const exceptions = [];
  if (detectCondition(statement)) conditions.push("原文含条件/前提，见 statement 与证据");
  if (detectException(statement)) exceptions.push("原文含例外，见 statement 与证据");
  const identity = factIdentity({
    nativeId: f.nativeId,
    scopeUri: meta.scopeUri,
    uri: meta.uri,
    docRevision: meta.docRevision,
    statement,
    extractionVersion: meta.extractionVersion
  });
  return {
    id: identity.id,
    nativeId: identity.nativeId ?? null,
    revision: identity.revision,
    native: identity.native,
    statement,
    tags: f.tags,
    evidenceLevel: f.evidenceLevel,
    evidenceLevels: f.evidenceLevels,
    evidenceStatus: f.evidenceLevel,
    conditions,
    exceptions,
    answersGap: inferGapKinds(statement, f.tags),
    answersGapSource: "inferred",
    entities: extractEntities(statement),
    relations: [],
    requires: [],
    sourceUri: meta.uri,
    scopeUri: meta.scopeUri,
    docRevision: meta.docRevision,
    span: null,
    negation: detectNegation(statement),
    hedge: detectHedge(statement),
    fetchedAt: Date.now()
  };
}

export function parseTopicList(payload) {
  // Tolerant to {data:{item:[...]}} | {items:[...]} | array
  const items = payload?.result?.memories ?? payload?.result?.items ?? payload?.data?.item ?? payload?.items ?? payload?.data ?? payload;
  if (!Array.isArray(items)) return [];
  return items
    .map((it) => ({
      uri: it?.uri ?? it?.target_uri ?? it?.path ?? it?.thscode ?? "",
      title: it?.title ?? it?.name ?? it?.abstract ?? "",
      score: it?.score ?? it?.relevance ?? null,
      abstract: it?.abstract ?? it?.content ?? it?.text ?? ""
    }))
    .filter((x) => typeof x.uri === "string" && x.uri.startsWith("viking://"));
}
