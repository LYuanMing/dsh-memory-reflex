import { splitTags, detectCondition, detectException, detectHedge, detectNegation, normalizeSpace } from "../util/text.mjs";
import { factIdentity } from "./identity.mjs";
import { classifyAssertion } from "./assertion.mjs";

// Native ids may carry a disambiguating suffix (F001a/F001b) when one
// historical document was split into two independently citable assertions.
// The numeric body stays the production id; the suffix is part of nativeId.
const FACT_LINE = /^\s*[-*]\s+(F\d{3,}[a-z]?|X[0-9a-f]{12})\s*[\[【]([^\]】]*)[\]】]\s*(.*)$/;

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
  // A numeric assignment or an explicit value change ("timeout 900 → 300")
  // is parameter knowledge even when the sentence never says 参数/配置/值.
  { gap: "parameter", re: /(参数|配置|阈值|端口|串口|波特率|token|上限|值|[A-Za-z_][A-Za-z0-9_.-]*\s*(?:=|:|：)\s*\d|\d+(?:\.\d+)?\s*(?:→|->)\s*\d+(?:\.\d+)?)/i },
  { gap: "procedure", re: /(步骤|先|然后|执行|命令|运行|烧录|安装|启动)/ },
  { gap: "condition", re: /(条件|前提|仅当|如果|只有|适用于)/ },
  { gap: "failure_cause", re: /(失败|错误|报错|异常|超时|不能|不可|原因|port_held|占用|独占|access is denied|拒绝访问|denied|permission)/i },
  { gap: "definition", re: /(是指|指的是|定义为|称为|含义)/ },
  { gap: "counterexample", re: /(反例|未验证|未证实|不支持|相反|例外)/ }
];

export function inferGapKinds(statement, tags = []) {
  const text = statement + " " + tags.join(" ");
  return GAP_HINTS.filter((h) => h.re.test(text)).map((h) => h.gap);
}

const ENTITY_STOP = new Set([
  "the","and","with","for","from","this","that","these","those","then","than","into","onto","over","under",
  "error","errors","failed","failure","cannot","could","would","should","exception","stderr","stdout","traceback",
  "access","denied","timeout","timed","exit","code","command","output","result","value","file","path","task",
  "user","agent","tool","call","args","argument","function","return","async","await","true","false","null",
  "undefined","const","let","var","run_code","pwsh","read","grep","glob","edit","write","bash","shell","phase"
]);
const ENTITY_ACTION = new Set([
  "分析","检查","查看","解释","说明","总结","比较","修复","实现","记录","评估","确认","判断","处理","继续","开始","完成",
  "下一步","为什么","问题","原因","结果","方法","情况","影响","作用","内容","信息","数据","代码","功能","时候",
  "打不开","跑不通","找不到","读不到","写不进","连不上"
]);
const PARAM_ENTITY = new Set(["默认值","默认","上限","下限","阈值","参数","配置","版本","步骤","流程","限制","原因","问题","方法","情况","时候","地方","东西","已知限制","已知问题"]);
const CJK_SPLIT = /(?:的|了|是|在|和|与|或|及|并|而|但|就|都|也|很|要|会|能|可以|如何|怎么|什么|多少|哪些|是否|目前|现在|然后|因此|所以|但是|并且|以及|对于|通过|进行|需要|必须|应该|可能|已经|没有|一个|这个|那个|我们|你们|他们|其中|同时)/g;


/**
 * Question-oriented entity extraction.  The generic extractor deliberately
 * keeps long CJK runs together, which is right for statements but turns a
 * question such as "在什么条件下事实集合值得注入？" into one clause.  A need
 * focus must be a thing, not the question, so strip interrogative frames and
 * predicate tails here before falling back to the generic extractor.
 */
export function extractQuestionEntities(question) {
  const base = extractEntities(question);
  const text = String(question ?? "");
  const out = [];
  const seen = new Set();
  const push = (raw) => {
    const token = String(raw ?? "").trim().replace(/^[的在了和与或及并而但就都也很要会能可]+/, "").replace(/[的吗呢啊吧？?。.!！]+$/, "");
    const maxLength = /^[A-Za-z]/.test(token) ? 64 : 16;
    if (token.length < 2 || token.length > maxLength) return;
    if (ENTITY_STOP.has(token.toLowerCase()) || PARAM_ENTITY.has(token) || ENTITY_ACTION.has(token)) return;
    if (seen.has(token)) return;
    seen.add(token);
    out.push(token);
  };
  for (const entity of base) {
    if (/^[A-Za-z]/.test(entity) || /[A-Za-z0-9_]/.test(entity)) push(entity);
  }
  let body = text
    .replace(/^\s*(?:请问|请|说明|告诉我)?\s*/, "")
    .replace(/^(?:在)?(?:什么|哪些|哪种|哪个|为何|为什么|怎么|怎样|如何)(?:条件|情况|场景|前提|时候|阶段|方式|方法)?下?/, "")
    .replace(/(值得|需要|应该|应当|必须|可以|能够|能|会|要|如何|怎么|怎样|为什么|是什么|有哪些|是多少|多少|是什么样|吗|呢|？|\?|。|！|!).*$/, "")
    .trim();
  body = body.replace(/[A-Za-z][A-Za-z0-9_.-]*/g, " ");
  for (const piece of body.split(CJK_SPLIT)) {
    const token = piece.replace(/^(有哪些|有什么|是多少|怎么办|为什么|是否|如何|怎么|怎样)/, "").trim();
    if (token.length < 2 || token.length > 16) continue;
    if (!/[\u4e00-\u9fff]/.test(token)) continue;
    if (PARAM_ENTITY.has(token) || ENTITY_ACTION.has(token) || ENTITY_STOP.has(token.toLowerCase())) continue;
    if (seen.has(token)) continue;
    seen.add(token);
    out.push(token);
  }
  return out.length ? out : base;
}

export function extractEntities(statement) {
  const s = String(statement ?? "");
  const out = [];
  const seen = new Set();
  const push = (raw) => {
    const token = String(raw ?? "").replace(/[),.;:!?]+$/g, "").replace(/^[(]+/g, "");
    if (!token || token.length < 3 || token.length > 64) return;
    const lower = token.toLowerCase();
    if (ENTITY_STOP.has(lower) || PARAM_ENTITY.has(token)) return;
    if (/^[a-z]+$/i.test(token) && !/[A-Z0-9_]/.test(token) && token.length < 5) return;
    if (seen.has(lower)) return;
    seen.add(lower);
    out.push(token);
  };
  for (const m of s.matchAll(/\bPhase\s+\d+(?:\.\d+)*/gi)) push(m[0].replace(/\s+/g, " "));
  for (const m of s.matchAll(/[A-Za-z][A-Za-z0-9_.-]{2,}/g)) {
    const token = m[0];
    if (/^[A-Za-z]:[\\/]/.test(token)) continue;
    if (token.includes("/") || token.includes("\\")) {
      const base = token.split(/[\\/]/).pop();
      if (base && base.length >= 3 && /[._-]/.test(base)) push(base);
      continue;
    }
    push(token);
  }
  for (const m of s.matchAll(/[\u4e00-\u9fff]{2,24}/g)) {
    const run = m[0].replace(/^(请|说明|请问|什么是|什么叫|什么|如何|怎么|怎样|为什么|哪些|哪个|哪种|多少|是否|目前|现在)/, "");
    for (const piece of run.split(CJK_SPLIT)) {
      const token = piece.replace(/^(有哪些|有什么|是多少|怎么办|为什么|是否|如何|怎么|怎样)/, "")
        .replace(/(有哪些|有什么|是多少|怎么办|有为|是有|的是|[有为是])$/, "");
      if (token.length < 2 || token.length > 16) continue;
      if (PARAM_ENTITY.has(token) || ENTITY_ACTION.has(token) || ENTITY_STOP.has(token.toLowerCase())) continue;
      if (seen.has(token.toLowerCase())) continue;
      seen.add(token.toLowerCase());
      out.push(token);
      if (out.length >= 36) return out;
    }
  }
  return out.slice(0, 36);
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
    facts: facts.map((f, index) => finalizeFact(f, { uri, docRevision, scopeUri, extractionVersion, sourceOrder: index }))
  };
}

function finalizeFact(f, meta) {
  const statement = normalizeSpace([f.statement, ...f.continuation].join(" "));
  const conditions = [];
  const exceptions = [];
  // An explicit "条件：…" carries the actual condition text, which the
  // applicability check needs to decide whether the task still satisfies it.
  const explicitCondition = statement.match(/条件\s*[：:]\s*([^。；;]+)/);
  if (explicitCondition) conditions.push(explicitCondition[1].trim());
  else if (detectCondition(statement)) conditions.push("原文含条件/前提，见 statement 与证据");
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
    assertionType: classifyAssertion(statement, { tags: f.tags }),
    sourceOrder: meta.sourceOrder ?? null,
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
      abstract: it?.abstract ?? it?.content ?? it?.text ?? "",
      content: it?.content ?? null
    }))
    .filter((x) => typeof x.uri === "string" && x.uri.startsWith("viking://"));
}
