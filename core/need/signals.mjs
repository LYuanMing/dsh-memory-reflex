import { detectNegation, normalizeSpace } from "../util/text.mjs";
import { extractEntities } from "../facts/parser.mjs";

const GENERIC = new Set([
  "the","and","with","for","from","this","that","these","those","then","than","into","onto","over","under",
  "error","errors","failed","failure","cannot","could","would","should","exception","stderr","stdout","traceback",
  "access","denied","timeout","timed","exit","code","command","output","result","value","file","path","task",
  "user","agent","tool","call","args","argument","function","return","async","await","true","false","null",
  "undefined","const","let","var","run_code","pwsh","read","grep","glob","edit","write","bash","shell","phase",
  "recorded","updated","created","saved","written","deleted","inserted","success","ok","done","completed","started","stopped",
  "status","enabled","disabled","present","absent","count","total","items","rows","record","entry"
]);
const ENTITY_ACTION = new Set([
  "分析","检查","查看","解释","说明","总结","比较","修复","实现","记录","评估","确认","判断","处理","继续","开始","完成",
  "下一步","为什么","问题","原因","结果","方法","情况","影响","作用","内容","信息","数据","代码","功能","时候",
  "打不开","跑不通","找不到","读不到","写不进","连不上"
]);
const PARAM_WORDS = new Set(["默认值","默认","上限","下限","阈值","参数","配置","版本","步骤","流程","限制","原因","问题","方法","情况","时候","地方","东西","已知限制","已知问题"]);
const CJK_PARTICLES = /(?:的|了|是|在|和|与|或|及|并|而|但|就|都|也|很|要|会|能|可以|如何|怎么|什么|多少|哪些|是否|目前|现在|然后|因此|所以|但是|并且|以及|对于|通过|进行|需要|必须|应该|可能|已经|没有|一个|这个|那个|我们|你们|他们|其中|同时)/g;

const GENERIC_ERROR_WORDS = new Set(["stderr", "stdout", "exception", "error", "errors", "failed", "failure", "cannot", "could", "open", "access", "denied", "timeout", "exit", "code", "command", "probe", "traceback", "warning"]);

export function isIdentifierLike(entity) {
  const s = String(entity ?? "");
  if (s.length < 2) return false;
  if (GENERIC_ERROR_WORDS.has(s.toLowerCase())) return false;
  // Identifiers, paths, ports, versions and CJK nouns are usable subjects; a bare
  // English verb or adjective is not.
  return /[0-9]/.test(s) || /[\/._-]/.test(s) || /[A-Z].*[A-Z]/.test(s) || /[\u4e00-\u9fff]/.test(s);
}

function cleanEnglish(token) {
  return token.replace(/[),.;:!?]+$/g, "").replace(/^[(]+/g, "");
}

/** Extract technical entities without treating every word as a subject. */
export function technicalEntities(text, { max = 20 } = {}) {
  const s = String(text ?? "");
  const out = [];
  const seen = new Set();
  const push = (raw) => {
    const token = cleanEnglish(raw);
    if (!token || token.length < 3 || token.length > 64) return;
    const lower = token.toLowerCase();
    if (GENERIC.has(lower) || PARAM_WORDS.has(token)) return;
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
    let run = m[0].replace(/^(请|说明|请问|什么是|什么叫|什么|如何|怎么|怎样|为什么|哪些|哪个|哪种|多少|是否|目前|现在)/, "");
    for (const piece of run.split(CJK_PARTICLES)) {
      const t = piece.replace(/^(有哪些|有什么|是多少|怎么办|为什么|是否|如何|怎么|怎样)/, "").replace(/(有哪些|有什么|是多少|怎么办|有为|是有|的是|[有为是])$/, "");
      if (t.length < 2 || t.length > 16) continue;
      if (PARAM_WORDS.has(t) || ENTITY_ACTION.has(t) || GENERIC.has(t.toLowerCase())) continue;
      if (seen.has(t.toLowerCase())) continue;
      seen.add(t.toLowerCase());
      out.push(t);
      if (out.length >= max) return out;
    }
  }
  return out.slice(0, max);
}

export function novelEntities({ text = "", known = new Set(), max = 3 } = {}) {
  const knownLower = new Set([...known].map((e) => String(e).toLowerCase()));
  return technicalEntities(text, { max: max * 4 })
    .filter((e) => !knownLower.has(e.toLowerCase()))
    .slice(0, max);
}

function sentenceAround(text, entity) {
  const s = String(text ?? "");
  const idx = s.toLowerCase().indexOf(String(entity).toLowerCase());
  if (idx < 0) return "";
  const start = Math.max(0, s.lastIndexOf("。", idx), s.lastIndexOf(".", idx), s.lastIndexOf("\n", idx));
  const ends = ["。", ".", "\n"].map((p) => s.indexOf(p, idx)).filter((i) => i > 0);
  const end = ends.length ? Math.min(...ends) + 1 : s.length;
  return s.slice(start, end);
}

function numericPairs(text) {
  const pairs = new Map();
  // Require an explicit assignment/equality marker. A bare "key ... number"
  // match turns code line numbers ("status ... 19:") into value conflicts.
  for (const m of String(text ?? "").matchAll(/([A-Za-z_][A-Za-z0-9_.-]{2,})\s*(?:=|:|：|是|为|设置为|设为|默认值是|默认值为|默认值|默认)\s*(\d{2,})/g)) {
    pairs.set(m[1].toLowerCase(), m[2]);
  }
  return pairs;
}

function versions(text) {
  const out = [];
  for (const m of String(text ?? "").matchAll(/\bv?(\d+\.\d+(?:\.\d+)?)\b/g)) out.push(m[1]);
  return out;
}

/**
 * Deterministic, high-precision conflict check against currently visible
 * injected facts. It is intentionally narrow: polarity flip on the same
 * entity, a different value for the same named setting, or a different version
 * of the same subject. Anything semantic belongs to Tier-2, not this helper.
 */
export function conflictsWithInjected({ text = "", entities = [], injections = [] } = {}) {
  const body = String(text ?? "");
  const lowerText = body.toLowerCase();
  const hits = [];
  for (const rec of injections) {
    if (rec.compacted) continue;
    for (const fact of rec.facts ?? []) {
      const statement = String(fact.statement ?? "");
      const factEntities = extractEntities(statement);
      const lowerStatement = statement.toLowerCase();
      const shared = [...new Set([...entities, ...factEntities])]
        .filter((e) => e.length >= 2 && lowerStatement.includes(String(e).toLowerCase()) && lowerText.includes(String(e).toLowerCase()));
      if (!shared.length) continue;
      const polarity = detectNegation(statement) !== detectNegation(body);
      if (polarity) {
        const entity = shared[0];
        const a = sentenceAround(statement, entity);
        const b = sentenceAround(body, entity);
        if (detectNegation(a) !== detectNegation(b)) {
          hits.push({ factId: fact.id, nativeId: fact.nativeId ?? null, reason: "polarity", entity });
          continue;
        }
      }
      const fa = numericPairs(statement);
      const fb = numericPairs(body);
      for (const [key, value] of fa) {
        if (fb.has(key) && fb.get(key) !== value) {
          hits.push({ factId: fact.id, nativeId: fact.nativeId ?? null, reason: "value", key, before: value, after: fb.get(key) });
          break;
        }
      }
      if (hits.length && hits[hits.length - 1]?.factId === fact.id) continue;
      const va = versions(statement);
      const vb = versions(body);
      if (va.length && vb.length && va[0] !== vb[0] && shared.some((e) => /^[A-Za-z]/.test(e))) {
        hits.push({ factId: fact.id, nativeId: fact.nativeId ?? null, reason: "version", before: va[0], after: vb[0] });
      }
    }
    if (hits.length >= 2) break;
  }
  return hits.slice(0, 2);
}

/**
 * A tiny JSON status object such as {"recorded":true} acknowledges an action;
 * it does not reveal knowledge and must not trigger a knowledge need.
 */
export function isStatusOnlyOutput(text) {
  const s = String(text ?? "").trim();
  if (!s || s.length > 200) return false;
  if (!/^\{[^{}]*\}$/.test(s)) return false;
  try {
    const value = JSON.parse(s);
    if (!value || typeof value !== "object" || Array.isArray(value)) return false;
    const keys = Object.keys(value);
    if (keys.length === 0 || keys.length > 3) return false;
    return keys.every((key) => value[key] === null || typeof value[key] === "boolean" || typeof value[key] === "number" || (typeof value[key] === "string" && value[key].length <= 40));
  } catch {
    return false;
  }
}

export function resultSignature(text) {
  return normalizeSpace(String(text ?? "")
    .toLowerCase()
    .replace(/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}/g, "<uuid>")
    .replace(/\d+/g, "<n>"))
    .slice(0, 300);
}

export const INVESTIGATIVE = /(分析|调查|研究|为什么|原因|限制|兼容|性能|对比|排查|定位|设计|评估|审计|机制|方案|核对|验证|复现|测试|检查|确认|查看)/;
export function isInvestigativeTask(text) {
  return INVESTIGATIVE.test(String(text ?? ""));
}

// A successful result can answer an investigative task without introducing a
// brand-new entity: the task already names profileTokenBudget, and the result
// supplies "profileTokenBudget=4000". R13's legacy novelty test misses this.
// Return only bindings whose key is already part of the task or is a concrete
// technical identifier; ordinary prose and status output produce none.
export function successBindings({ text, entities = [], max = 2 } = {}) {
  const body = String(text ?? "").slice(0, 1600);
  const wanted = new Set((entities ?? []).map((e) => String(e)).filter((e) => /^[A-Za-z][A-Za-z0-9_.-]{2,}$/.test(e)));
  const out = [];
  const seen = new Set();
  const binding = /([A-Za-z][A-Za-z0-9_.-]{2,})\s*(?:=|:)\s*([^\s,;，；]+)/g;
  for (const match of body.matchAll(binding)) {
    const key = match[1];
    const value = match[2].replace(/[.)]+$/, "");
    if (!value || value.length > 80) continue;
    const technical = wanted.has(key) || key.includes("_") || key.length >= 12 || /^(rev|revision|version)$/i.test(key);
    if (!technical) continue;
    if (/^https?$/i.test(key)) continue;
    const statement = match[0].replace(/\s+/g, " ").trim();
    const dedupe = key.toLowerCase();
    if (seen.has(dedupe)) continue;
    seen.add(dedupe);
    out.push({ key, value, statement });
    if (out.length >= max) break;
  }
  return out;
}

// A successful result can also disclose a property of an object the task
// already names, without a key=value pair: "session.v4.jsonl.zstd contains 9
// independent zstd frames." Keep this narrower than "any sentence with a
// number": the named object must occur in the result and the sentence must
// assert a property (contains/is/has/...). Status-only output never qualifies.
export function successDisclosure({ text, entities = [] } = {}) {
  const body = String(text ?? "").slice(0, 1600);
  if (!body || isStatusOnlyOutput(body)) return null;
  const lower = body.toLowerCase();
  for (const raw of entities ?? []) {
    const entity = String(raw ?? "").trim();
    if (entity.length < 3) continue;
    const pos = lower.indexOf(entity.toLowerCase());
    if (pos < 0) continue;
    const sentence = body.slice(Math.max(0, pos - 60), Math.min(body.length, pos + 220));
    const assertsProperty = /(contains|consists|has|have|is|are|includes|为|是|包含|共有|共|由.*组成)/i.test(sentence);
    const hasConcrete = /\d/.test(sentence.replace(/\bv\d+(?:\.\d+)*\b/gi, ""));
    if (assertsProperty && hasConcrete) return { key: entity, statement: sentence.replace(/\s+/g, " ").trim() };
  }
  return null;
}

// Questions with a self-contained computation or formatting answer do not need
// long-term project knowledge. Keep the list narrow: these are not questions
// about the repository, its configuration, or prior decisions.
export const NON_MEMORY_QUERY = /^\s*\d+\s*[+\-*/×÷]\s*\d+|当前时间|现在几点|今天几号|\btranslate\b|翻译|生成.{0,20}(?:uuid|随机)|随机.{0,20}(?:uuid|数)|^\s*(?:写|实现|生成).{0,20}(?:算法|函数|代码)|格式化|format.{0,10}json|总结这句话|润色/i;
export function isNonMemoryQuery(text) { return NON_MEMORY_QUERY.test(String(text ?? "")); }
