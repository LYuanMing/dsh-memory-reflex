import { normalizeSpace } from "../util/text.mjs";

const STOP = new Set(["用户", "助手", "我们", "这里", "因此", "所以", "但是", "并且", "以及", "可以", "需要", "进行", "通过", "对于", "其中", "同时", "这个", "那个", "一个", "没有", "不是", "第一版", "第二版", "第三版"]);

const QUESTION_ATTR = /的\s*([^，。？?]{1,20}?)(?:是什么|是多少|为多少|如何|怎么|有哪些|是啥|必须是多少)/;

const SEQ = /(操作步骤|步骤如下|流程如下|先[^。；]{2,80}(?:然后|再)|第[一二三1-3]步|执行以下|运行以下)/;
const COND = /(仅当|如果|当(?!前)|前提是|条件是|只有[^。；]{0,80}才)/;
const FAIL = /(失败|错误|异常|超时|无法|不能|不可)/;
const CAUSE = /(原因|因为|由于|导致|根因)/;
const COUNTER = /(反例|失败记录|未验证|未证实|不支持|相反|例外|推翻|否证)/;
const DEF = /(是指|指的是|定义为|称为|含义是|含义)/;
const VERSION = /(?:版本|version|@)\s*(?:为|是|：|:)?\s*[vV]?(\d+\.\d+(?:\.\d+)?)|\bv\d+\.\d+(?:\.\d+)?\b|\b\d+\.\d+\.\d+\b/i;
const PREMISE = /(不再|取消|没有|并非|不是|废弃|撤销).{0,30}(版本|MVP|划分|限制)|(版本|MVP|划分).{0,30}(取消|不再|没有|废弃|撤销)/;

function clauses(text) {
  return String(text ?? "").split(/[，,；;。\n]/).map((s) => s.trim()).filter(Boolean);
}

function escapeRegex(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function containsEntity(text, entity) { return entityIn(text, entity); }

function entityIn(text, entity) {
  const e = String(entity ?? "").trim();
  if (!e) return false;
  const t = String(text ?? "").toLowerCase();
  const needle = e.toLowerCase();
  if (/^[a-z0-9_.@/-]+$/i.test(e)) {
    const re = new RegExp("(^|[^a-z0-9_./-])" + escapeRegex(needle) + "([^a-z0-9_./-]|$)", "i");
    return re.test(t);
  }
  return t.includes(needle);
}

function quoteWrapped(clause) {
  return /[“"][^”"]*(?:先|然后|步骤|流程)[^”"]*[”"]/.test(clause);
}

export function primaryEntity(need) {
  for (const e of need?.entities ?? []) {
    const s = String(e ?? "").trim();
    if (s.length >= 2 && !STOP.has(s)) return s;
  }
  return null;
}

export function attributeTokens(need) {
  const q = String(need?.question ?? "");
  const m = q.match(QUESTION_ATTR);
  const raw = (m?.[1] ?? "")
    .replace(/必须|到底|究竟|大概|一般|具体/g, "")
    .replace(/(?:应设|应该|应当|需要|必须|设为|取|设)+$/g, "")
    .trim();
  // No explicit attribute phrase: treat it as a scenario question and let
  // parameterSupport require a concrete entity binding instead of inventing a
  // token from the gap type (which would demand the literal word "parameter").
  if (!raw) return [];
  return raw.split(/[或/、|]/).map((s) => s.trim()).filter(Boolean);
}

function versionSupport(need, fact, entity) {
  for (const c of clauses(fact.statement)) {
    if (entityIn(c, entity) && VERSION.test(c)) return true;
  }
  return false;
}

function parameterSupport(need, fact, entity) {
  const tokens = attributeTokens(need).filter((t) => !/^(取值或限制|取值|限制|参数|多少)$/.test(t));
  const binding = new RegExp(escapeRegex(entity) + "\\s*(?:[=:：]|定为|设为|为|是|默认)\\s*[^，,；;。]{0,20}\\d", "i");
  const limitMarker = /(上限|下限|默认|最大|最小|阈值|范围|不超过|至少|最多|限制)/;
  for (const c of clauses(fact.statement)) {
    if (!entityIn(c, entity)) continue;
    if (tokens.length) {
      const namesAttribute = tokens.some((t) => c.toLowerCase().includes(t.toLowerCase()));
      if (!namesAttribute) continue;
      if (binding.test(c) || (limitMarker.test(c) && /\d/.test(c))) return true;
    } else if (binding.test(c)) {
      // Generic "取值或限制" questions carry no attribute name. A limit word in
      // the fact may just echo the question, so require an explicit binding.
      return true;
    }
  }
  return false;
}

function stepSupport(need, fact, entity) {
  for (const c of clauses(fact.statement)) {
    if (!entityIn(c, entity)) continue;
    if (quoteWrapped(c)) continue;
    if (SEQ.test(c)) return true;
  }
  return false;
}

function conditionSupport(need, fact, entity) {
  for (const c of clauses(fact.statement)) {
    if (entityIn(c, entity) && COND.test(c)) return true;
  }
  return false;
}

function failureSupport(need, fact, entity) {
  for (const c of clauses(fact.statement)) {
    if (entityIn(c, entity) && FAIL.test(c) && CAUSE.test(c)) return true;
  }
  return false;
}

function counterSupport(need, fact, entity) {
  for (const c of clauses(fact.statement)) {
    if (entityIn(c, entity) && COUNTER.test(c)) return true;
  }
  return false;
}

function definitionSupport(need, fact, entity) {
  for (const c of clauses(fact.statement)) {
    if (entityIn(c, entity) && DEF.test(c)) return true;
  }
  return false;
}

function gapSupport(need, fact, entity) {
  switch (need.gap?.type) {
    case "version": return versionSupport(need, fact, entity);
    case "parameter": return parameterSupport(need, fact, entity);
    case "step": return stepSupport(need, fact, entity);
    case "condition": return conditionSupport(need, fact, entity);
    case "failure_cause": return failureSupport(need, fact, entity);
    case "counterexample": return counterSupport(need, fact, entity);
    case "definition": return definitionSupport(need, fact, entity);
    default: return false;
  }
}

export function scopeCompatible(need, fact) {
  const wanted = need?.scopeUri;
  const actual = fact?.scopeUri;
  if (!wanted || !actual) return true;
  const a = String(wanted).endsWith("/") ? String(wanted) : String(wanted) + "/";
  const b = String(actual);
  return b === wanted || b.startsWith(a) || (b.endsWith("/") ? b : b + "/").startsWith(a);
}

/**
 * Grounding is the hard pre-gate for fact selection: a fact must be about the
 * need's focus entity, stay in scope, and actually carry the needed attribute
 * or gap. It is intentionally conservative; abstaining is preferable to
 * injecting a nearby but wrong fact.
 */
export function assessGrounding({ need, fact, allowPremiseCorrection = true }) {
  const entity = primaryEntity(need);
  if (!entity) return { ok: false, reason: "no_focus_entity", entity: null };
  if (!scopeCompatible(need, fact)) return { ok: false, reason: "scope_mismatch", entity };
  const text = normalizeSpace(fact.statement ?? "");
  if (!entityIn(text, entity)) return { ok: false, reason: "entity_mismatch", entity };
  const premiseQuestion = /(MVP|V0\.1|V1\.0|版本划分|划分)/i.test(need.question ?? "");
  if (allowPremiseCorrection && premiseQuestion && PREMISE.test(text)) {
    return { ok: true, reason: null, method: "premise_correction", entity };
  }
  if (!gapSupport(need, fact, entity)) {
    return { ok: false, reason: "attribute_gap_mismatch", entity };
  }
  return { ok: true, reason: null, method: "grounded:" + (need.gap?.type ?? "unknown"), entity };
}
