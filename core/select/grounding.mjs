import { normalizeSpace } from "../util/text.mjs";
import { GAP_TYPES } from "../need/model.mjs";
import { assertionUsable } from "../facts/assertion.mjs";
import { factSemantics, needSemantics, ownerRelation, unitForEntity } from "../facts/semantics.mjs";
import { currentValuesFor } from "../facts/values.mjs";

const STOP = new Set(["用户", "助手", "我们", "这里", "因此", "所以", "但是", "并且", "以及", "可以", "需要", "进行", "通过", "对于", "其中", "同时", "这个", "那个", "一个", "没有", "不是", "第一版", "第二版", "第三版"]);

const QUESTION_ATTR = /的\s*([^，。？?]{1,40}?)\s*(?:(?:应设|应该|应当|需要|必须|设为|取|设)\s*)?(?:为|是)?\s*(?:多少|什么|啥|如何|怎么|有哪些|是什么|是多少|为多少|是啥)/;

const SEQ = /(操作步骤|步骤如下|流程如下|先[^。；]{2,80}(?:然后|再)|第[一二三1-3]步|执行以下|运行以下)/;
// A procedure label alone is not a step answer. The clause must describe an
// operation ("命令/执行/运行/调用/使用 --flag/步骤/流程"), not merely mention
// that something happens during execution or list a tool feature. Without this
// guard a design principle containing "执行期间 ... 必须" or a changelog line
// listing new flags is accepted as the answer to "what are the steps".
const OPERATIONAL = /(?:命令|执行(?!期间)|运行|调用|使用\s*`?--|操作步骤|步骤|流程|先[^。；]{2,80}(?:然后|再)|第[一二三1-3]步)/i;
const COND = /(仅当|如果|当(?!前)|前提是|条件是|只有[^。；]{0,80}才)/;
const LIMIT_Q = /(已知限制|有哪些限制|功能边界|职责边界|能力边界|未解决问题|运行限制|使用限制|已知问题|局限|边界是什么|限制是什么)/;
const LIMIT_FACT = /(限制|不支持|仅支持|无法|不能|边界|局限|尚未|未实现|已知问题|风险|注意)/;
const FAIL = /(失败|错误|异常|超时|无法|不能|不可)/;
const CAUSE = /(原因|因为|由于|导致|根因)/;
const COUNTER = /(反例|失败记录|未验证|未证实|不支持|相反|例外|推翻|否证|撤回|已撤回|被撤回|冲突)/;
const DEF = /(是指|指的是|定义为|称为|含义是|含义)/;
const VERSION = /(?:版本|version|@)\s*(?:为|是|：|:)?\s*[vV]?(\d+\.\d+(?:\.\d+)?)|\bv\d+\.\d+(?:\.\d+)?\b|\b\d+\.\d+\.\d+\b/i;
const PREMISE = /(不再|取消|没有|并非|不是|废弃|撤销).{0,30}(版本|MVP|划分|限制)|(版本|MVP|划分).{0,30}(取消|不再|没有|废弃|撤销)/;

function clauses(text) {
  return String(text ?? "").split(/[，,；;。\n]/).map((s) => s.trim()).filter(Boolean);
}

// A fact may quote the user's question ("问题「…有哪些限制？」") or an earlier
// message. Quoted text records what was asked, not what the fact asserts; keep
// it from satisfying a limitation/condition support check on its own.
function stripQuotedSpans(text) {
  return String(text ?? "")
    .replace(/「[^」]*」/g, " ")
    .replace(/“[^”]*”/g, " ")
    .replace(/"[^"]*"/g, " ");
}

const NEGATED_GAP = {
  step: /(?:无|没有|未|缺少|不含|不包括|并无|并没有|未提供|未给出|未说明)[^，。；]{0,12}(?:操作步骤|步骤|流程|执行步骤)/,
  version: /(?:无|没有|未|缺少|不含|不包括|未提供|未说明)[^，。；]{0,12}(?:版本|version)/i,
  parameter: /(?:无|没有|未|缺少|不含|不包括|未提供|未说明)[^，。；]{0,12}(?:取值|限制|参数|阈值|默认值)/,
  condition: /(?:无|没有|未|缺少|不含|不包括)[^，。；]{0,12}(?:条件|前提)/,
  failure_cause: /(?:无|没有|未|缺少|不含|不包括)[^，。；]{0,12}(?:原因|根因)/,
  counterexample: /(?:无|没有|未|缺少|不含|不包括)[^，。；]{0,12}(?:反例|失败记录)/,
  definition: /(?:无|没有|未|缺少|不含|不包括)[^，。；]{0,12}(?:定义|含义)/
};

function negatedGap(text, type) {
  return NEGATED_GAP[type]?.test(String(text ?? "")) ?? false;
}

function escapeRegex(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function isLimitationQuestion(need) {
  const q = String(need?.question ?? "");
  return LIMIT_Q.test(q) && !/(取值|上限|下限|阈值|参数|默认值|默认|配置项|配置)/.test(q);
}

export function containsEntity(text, entity) { return entityIn(text, entity); }

// A compound sub-proposition is about one subject. Facts often introduce the
// subject in the first clause and state the limit/parameter in a later one; a
// clause-local entity test rejects exactly those facts. Bind at fact level for
// sub-propositions only, and never across an explicitly different entity.
function clauseBound(need, fact, entity, clause) {
  if (entityIn(clause, entity)) return true;
  if (!need?.structure?.compoundOf) return false;
  if (!entityIn(fact?.statement ?? "", entity)) return false;
  const other = (need.entities ?? []).some((item) => item
    && String(item).toLowerCase() !== String(entity).toLowerCase()
    && entityIn(clause, item));
  return !other;
}

function entityIn(text, entity) {
  const e = String(entity ?? "").trim();
  if (!e) return false;
  const t = String(text ?? "").toLowerCase();
  const needle = e.toLowerCase();
  if (/^[a-z0-9_.@/-]+$/i.test(e)) {
    const re = new RegExp("(^|[^a-z0-9_./-])" + escapeRegex(needle) + "([^a-z0-9_./-]|$)", "i");
    if (re.test(t)) return true;
    // A prompt names the launcher ("device-cli.cmd diag") while the fact names
    // the executable without its extension ("device-cli diag ..."). They are
    // the same subject; an exact filename match is not required.
    const ext = needle.match(/^(.+?)\.(cmd|exe|ps1|bat|sh)$/i);
    if (ext) {
      const base = new RegExp("(^|[^a-z0-9_./-])" + escapeRegex(ext[1]) + "([^a-z0-9_./-]|$)", "i");
      return base.test(t);
    }
    return false;
  }
  return t.includes(needle);
}

// A need may name a revision ("BX-7 rev 1") while a general rule only names the
// device ("on BX-7 ..."). The rule applies unless it explicitly names another
// revision; an unqualified rule is not silently narrowed to one revision.
const REV_SUFFIX = /^(.*?)\s+(?:rev|revision)\s*([A-Za-z0-9_.-]+)$/i;
function entityMatches(text, entity) {
  if (entityIn(text, entity)) return true;
  const m = String(entity ?? "").trim().match(REV_SUFFIX);
  if (!m) return false;
  if (!entityIn(text, m[1])) return false;
  const wanted = m[2].toLowerCase();
  const revs = [...String(text ?? "").matchAll(/\b(?:rev|revision)\s*([A-Za-z0-9_.-]+)/gi)].map((x) => x[1].toLowerCase());
  return revs.length === 0 || revs.includes(wanted);
}

function quoteWrapped(clause) {
  return /[“"][^”"]*(?:先|然后|步骤|流程)[^”"]*[”"]/.test(clause);
}

export function primaryEntity(need) {
  // The detector's structured focus is the subject the need was admitted for;
  // the raw entity list is extraction order and may start with a broader
  // product name ("OpenViking") while the decision is about "Phase 4.2".
  const focus = String(need?.structure?.focus ?? "").trim();
  if (focus.length >= 2 && !STOP.has(focus)) return focus;
  for (const e of need?.entities ?? []) {
    const s = String(e ?? "").trim();
    if (s.length >= 2 && !STOP.has(s)) return s;
  }
  return null;
}

function cleanAttribute(raw) {
  return String(raw ?? "")
    .replace(/必须|到底|究竟|大概|一般|具体/g, "")
    .replace(/\s*(?:分别|各自)\s*$/g, "")
    .replace(/\s*(?:的)?\s*(?:取值|数值|参数值|值)\s*$/g, "")
    .replace(/\s*(?:默认|当前|目前)\s*$/g, "")
    // "当前生效值" / "实际生效值": 生效/有效 qualify the value, they do not name
    // an attribute. Without this the whole phrase becomes an unmatchable token
    // and a fact that clearly states recallCompressTimeoutMs=110000 is rejected.
    .replace(/\s*(?:当前|目前|实际|现在)?\s*(?:生效|有效)\s*$/g, "")
    .replace(/\s*(?:应|应该|应当|需要|必须|可|可以)?\s*(?:设为|设置为|调整为|改为|改到|降到|调到|减少到|增加到|降低到|提高到|调低|提高|降低|减少|增加|调整|设|取)\s*(?:到|为|成)?\s*$/g, "")
    .trim();
}

export function attributeTokens(need) {
  const q = String(need?.question ?? "");
  const m = q.match(QUESTION_ATTR);
  let raw = cleanAttribute(m?.[1] ?? "");
  // "X 的 Y 的 timeout_secs 默认值" captures the whole phrase; the
  // attribute is the segment after the last possessive marker.
  if (raw.includes("的")) {
    const parts = raw.split("的").map((s) => s.trim()).filter(Boolean);
    raw = parts.length ? parts[parts.length - 1] : "";
  }
  // A captured phrase may include the component and modifiers before the
  // attribute ("Ollama 服务端实际 max_concurrent"). The attribute is the last
  // identifier; keeping the whole phrase would never match a fact.
  if (/\s/.test(raw)) {
    const parts = raw.split(/\s+/).map((s) => s.trim()).filter(Boolean);
    raw = parts.length ? parts[parts.length - 1] : "";
  }
  // A coordinated question asks for several attributes at once ("X 的默认值和
  // 上限分别是多少"). Treat each part as an attribute name instead of one
  // unmatchable phrase; the parts stay distinct so a fact that names either
  // attribute can ground. A single generic word still takes the generic path
  // below (a bare limit word is often just an echo of the question).
  const coordinated = raw.split(/(?:和|与|、|以及)/).map((s) => s.trim()).filter(Boolean);
  if (coordinated.length > 1) {
    const kept = coordinated.filter((t) => !/^(取值或限制|取值|限制|参数|多少)$/.test(t));
    if (kept.length) return kept;
  }
  // "配置回读 timeout 的值是多少" captures only the generic word 值. Recover
  // the attribute immediately before 的 instead of treating 值 as a key.
  if (!raw) {
    const m2 = q.match(/([A-Za-z][A-Za-z0-9_.-]{1,40})\s*的\s*(?:当前|旧|实际)?\s*(?:值|取值|数值|参数值|多少|上限|下限|默认值)/);
    if (m2) raw = m2[1];
  }
  // Questions often put the attribute before the copula without 的:
  // "当前 timeout 是多少", "timeoutMs 是多少毫秒". The possessive pattern
  // above does not match those, but the attribute is still explicit.
  if (!raw) {
    const m3 = q.match(/([A-Za-z][A-Za-z0-9_.-]{1,40})\s*(?:是|为)?\s*(?:多少|什么|啥)/);
    if (m3) raw = cleanAttribute(m3[1]);
  }
  // No explicit attribute phrase: treat it as a scenario question and let
  // parameterSupport require a concrete entity binding instead of inventing a
  // token from the gap type (which would demand the literal word "parameter").
  // A detector may already know the exact attribute name (structured need)
  // while the question phrasing ("X 的当前值是多少") defeats QUESTION_ATTR.
  // Reuse it only when it is a concrete attribute, never when it is just the
  // gap type ("parameter"), which would demand the literal word "parameter".
  if (!raw) {
    const required = String(need?.structure?.requiredAttribute ?? "").trim();
    if (required.length >= 2 && !GAP_TYPES.includes(required) && !STOP.has(required)) raw = required;
  }
  if (!raw) return [];
  return raw.split(/[或/、|]/).map((s) => s.trim()).filter(Boolean);
}

function versionSupport(need, fact, entity) {
  for (const c of clauses(fact.statement)) {
    if (negatedGap(c, "version")) continue;
    if (!entityIn(c, entity)) continue;
    // A long multi-topic clause can mention this entity in a path while the
    // only version literal belongs to another component. Require the version
    // literal to be near the entity instead of anywhere in the same clause.
    const lower = c.toLowerCase();
    const needle = String(entity ?? "").trim().toLowerCase();
    const positions = [];
    let from = 0;
    while (needle) {
      const at = lower.indexOf(needle, from);
      if (at < 0) break;
      positions.push(at);
      from = at + needle.length;
    }
    for (const match of c.matchAll(new RegExp(VERSION.source, "gi"))) {
      if (positions.some((at) => Math.min(Math.abs(match.index - at), Math.abs(match.index - (at + needle.length))) <= 24)) return true;
    }
  }
  return false;
}

export function bindingValues(statement, entity) {
  const e = String(entity ?? "").trim();
  if (!e) return [];
  // Prefer the role-aware extractor: a change record such as
  // "initial max_tokens: 4096 ... raised to 16384" answers 16384, not 4096.
  const roleValues = currentValuesFor(statement, e);
  if (roleValues.length) return roleValues;
  const text = normalizeSpace(statement ?? "").replace(/`/g, "");
  const escaped = escapeRegex(e);
  const out = [];
  const direct = new RegExp(escaped + "\\s*(?:/\\s*[\\p{L}][\\p{L}0-9_]*)?\\s*的?\\s*(?:[A-Za-z_][A-Za-z0-9_.-]*\\s*)?(?:参数|值|阈值)?\\s*(?:必须|需要)?\\s*(?:最终|目前|当前|本轮|本次|实际|默认|曾经|此前|原来)?\\s*(?:值)?\\s*(?:不|未|无需|不要)?\\s*(?:应|应该|应当)?\\s*(?:定为|定成|设为|设置为|默认为|取为|等于|写为|记为|配置为|调整为|改为|改到|降为|降到|提高到|升为|更新为|调低为|降低为|曾为|曾是|原为|此前为|旧值为|旧为|为|是|=|:|：)\\s*(-?\\d+(?:\\.\\d+)?)", "giu");
  for (const m of text.matchAll(direct)) out.push(Number(m[1]));
  const change = new RegExp(escaped + "[^，,；;。\\n]{0,32}?(-?\\d+(?:\\.\\d+)?)\\s*(?:→|->|改为|调整为|降到|提高到|降为|升为|更新为)\\s*(-?\\d+(?:\\.\\d+)?)", "giu");
  for (const m of text.matchAll(change)) out.push(Number(m[2]));
  return [...new Set(out)];
}

/** A URL carrying userinfo or a credential-shaped query parameter is not a
 *  safe answer surface: it must not be treated as a grounded value. */
function sensitiveUrl(value) {
  const u = String(value ?? "");
  if (/^https?:\/\/[^/\s@]+:[^/\s@]+@/i.test(u)) return true;
  const q = u.indexOf("?");
  if (q < 0) return false;
  return /(?:^|[?&])(?:token|access_token|api[_-]?key|key|secret|password|passwd|auth|authorization|signature|sig|credential|session)=/i.test(u.slice(q));
}

/** Non-numeric scalar bindings (string, URL, enum, boolean).  These are used
 *  only when the attribute is named and the value is syntactically bound
 *  (assignment, quoted token, URL or boolean); a shared word alone is not a
 *  match.  Credential-bearing URLs are omitted so grounding cannot select a
 *  fact that would inject a secret. */
export function scalarBindingValues(statement, entity, tokens = []) {
  const text = normalizeSpace(statement ?? "").replace(/`/g, "");
  const e = String(entity ?? "").trim();
  if (!e) return [];
  const out = [];
  const push = (v) => { const s = String(v ?? "").trim(); if (s && !/^-?\d+(?:\.\d+)?$/.test(s)) out.push(s); };
  for (const m of text.matchAll(/https?:\/\/[^\s，。；、)）`"']+/g)) {
    const around = text.slice(Math.max(0, m.index - 40), m.index + m[0].length + 20);
    if ((entityIn(around, e) || tokens.some((t) => around.toLowerCase().includes(String(t).toLowerCase()))) && !sensitiveUrl(m[0])) push(m[0]);
  }
  for (const token of tokens) {
    const t = escapeRegex(token);
    for (const m of text.matchAll(new RegExp(t + "\\s*(?:=|:|：)\\s*([A-Za-z_][A-Za-z0-9_.\\-/:]*)", "gi"))) { if (!/^https?:\/\//i.test(m[1])) push(m[1]); }
    for (const m of text.matchAll(new RegExp(t + "[^，。；\\n]{0,24}?[`\"]([^`\"]+)[`\"]", "gi"))) { if (!sensitiveUrl(m[1])) push(m[1]); }
  }
  for (const m of text.matchAll(/\b(true|false|yes|no|enabled|disabled|on|off)\b/gi)) {
    const around = text.slice(Math.max(0, m.index - 36), m.index + m[0].length + 12);
    if (entityIn(around, e) || tokens.some((t) => around.toLowerCase().includes(String(t).toLowerCase()))) push(m[1]);
  }
  return [...new Set(out)];
}

// A yes/no question can propose a concrete value ("X 应该设为 10 吗"). A fact
// that merely reports the current value 10, or merely permits it ("可以设为
// 10"), does not answer whether the proposal should be adopted. Require an
// explicit deontic marker near the proposed value; otherwise the answer is a
// policy claim, not a value observation.
function proposalValue(question) {
  const q = normalizeSpace(question ?? "");
  const cn = q.match(/(?:是否|要不要|可不可以|能否)?\s*(?:应|应该|应当|需要|必须)?\s*(?:将|把)?\s*(?:[^，。？?]{0,24}?的\s*)?([A-Za-z_][A-Za-z0-9_.-]{1,40})\s*(?:的)?\s*(?:参数|值|取值)?\s*(?:应该|应当|应|需要|必须|建议)?\s*(?:设为|设置为|改为|调整为|调到|取为|用)\s*(-?\d+(?:\.\d+)?)/);
  if (cn) return Number(cn[2]);
  const en = q.match(/\bshould\s+([A-Za-z_][A-Za-z0-9_.-]{1,40})\s+be\s+(?:set\s+to\s+)?(-?\d+(?:\.\d+)?)/i);
  return en ? Number(en[2]) : null;
}

const DEONTIC = /(不应|不得|不要|不能|禁止|避免|务必|应|应当|应该|必须|需要|建议|should\s+not|should|must|recommend)/i;

function hasDeonticPolarity(clause, value) {
  const text = String(clause ?? "");
  const number = String(value);
  const re = new RegExp("(?<![\\d.])" + escapeRegex(number) + "(?![\\d.])", "g");
  for (const m of text.matchAll(re)) {
    const around = text.slice(Math.max(0, m.index - 28), m.index + number.length + 18);
    if (DEONTIC.test(around)) return true;
  }
  return false;
}

function parameterSupport(need, fact, entity) {
  // A value in the wrong unit is not the requested value ("30 秒" cannot answer
  // "多少毫秒"). Only reject when both sides declare a unit; unknown stays open.
  // The unit must belong to this attribute's clause: a multi-key fact that also
  // mentions "tokens" elsewhere must not make a millisecond key look like tokens.
  const wantedUnit = needSemantics(need).unit;
  const allTokens = attributeTokens(need);
  // A coordinated list ("默认值和上限") keeps the limit words: each one names a
  // real attribute a fact can mention. A lone generic word is still dropped so
  // that "默认值是多少" does not demand the literal word 默认值.
  const tokens = allTokens.length > 1
    ? allTokens.filter((t) => !/^(取值或限制|取值|限制|参数|多少)$/.test(t))
    : allTokens.filter((t) => !/^(取值或限制|取值|限制|参数|多少|默认值|默认|上限|下限|最大值|最小值|阈值|范围|当前值|实际值|生效值|有效值)$/.test(t));
  const actualUnit = unitForEntity(fact.statement, entity) ?? tokens.map((t) => unitForEntity(fact.statement, t)).find(Boolean) ?? null;
  if (wantedUnit && actualUnit && wantedUnit !== actualUnit) return false;
  const limitMarker = /(上限|下限|默认|最大|最小|阈值|范围|不超过|至少|最多|限制)/;
  const yesNo = /吗|是否|应不应该|要不要|对不对|可不可以/.test(String(need.question ?? ""));
  const proposed = yesNo ? proposalValue(need.question) : null;
  const clauseMatch = (c) => {
    if (negatedGap(c, "parameter") && !yesNo) return false;
    const bound = clauseBound(need, fact, entity, c);
    if (!bound) return false;
    // A sub-proposition only needs a numeric/limit clause about its subject;
    // the question's attribute words need not appear verbatim in the fact.
    if (need?.structure?.compoundOf && /\d/.test(c)) return true;
    if (proposed !== null && !hasDeonticPolarity(c, proposed)) return false;
    const values = bindingValues(c, entity);
    const scalars = values.length ? [] : scalarBindingValues(c, entity, tokens);
    if (tokens.length) {
      const namesAttribute = tokens.some((t) => c.toLowerCase().includes(t.toLowerCase()));
      if (!namesAttribute) return false;
      // A binding (including "timeout/重试：300" and "timeout 900 -> 300") is
      // stronger evidence than a bare limit word, but keep the old fallback
      // for facts that phrase the limit without an equals/colon.
      const attributeBound = tokens.some((t) => bindingValues(c, t).length > 0);
      return values.length > 0 || scalars.length > 0 || attributeBound || (limitMarker.test(c) && /\d/.test(c));
    }
    // Generic "取值/限制" question: require an actual value binding. A bare
    // limit word is usually an echo of the question.
    return values.length > 0 || scalars.length > 0;
  };
  for (const c of clauses(fact.statement)) if (clauseMatch(c)) return true;
  // A sentence often introduces the subject once and lists values in a later
  // comma clause ("Phase 4.2 ...：默认 purpose=coding、max_tokens=6000").
  // Allow that association only inside one sentence, never across sentences.
  for (const s of String(fact.statement ?? "").split(/[。；;\n]/).map((x) => x.trim()).filter(Boolean)) {
    if (clauseMatch(s)) return true;
  }
  return false;
}

function stepSupport(need, fact, entity) {
  const task = String(need?.question ?? "");
  const taskFlash = /(?:\bflash\b|刷|烧录)/i.test(task);
  const taskErase = /(?:\berase\b|清空)/i.test(task);
  const entityAnywhere = entityMatches(fact.statement, entity);
  const labeledProcedure = fact.answersGap?.includes("procedure");
  for (const c of clauses(fact.statement)) {
    if (negatedGap(c, "step")) continue;
    if (!entityMatches(c, entity) && !(labeledProcedure && entityAnywhere)) continue;
    if (quoteWrapped(c)) continue;
    // flash and erase are different operations even when both are on BX-7.
    if (taskFlash && /(?:\berase\b|清空)/i.test(c) && !/(?:\bflash\b|刷|烧录)/i.test(c)) continue;
    if (taskErase && /(?:\bflash\b|刷|烧录)/i.test(c) && !/(?:\berase\b|清空)/i.test(c)) continue;
    if (SEQ.test(c)) {
      if (entityMatches(c, entity)) return true;
      // A procedure fact may introduce its subject in an earlier clause and put
      // the steps in a later one. That association is only valid when the later
      // clause names an actual operation or command; "先验证…再开…" inside a
      // configuration recommendation is not a step for the queried member.
      if (/(?:--[a-z][a-z-]*|执行|运行|调用|命令|步骤|流程|安装|配置|重启|烧录|刷写|启动|停止|关闭|打开|设置)/i.test(c)) return true;
      continue;
    }
    if (fact.answersGap?.includes("procedure") && OPERATIONAL.test(c) && /(?:--[a-z][a-z-]*|必须|应当|需要|不要)/i.test(c)) return true;
  }
  return false;
}

function limitationSupport(need, fact, entity) {
  for (const c of clauses(fact.statement)) {
    if (negatedGap(c, "condition")) continue;
    const asserted = stripQuotedSpans(c);
    if (clauseBound(need, fact, entity, asserted) && LIMIT_FACT.test(asserted)) return true;
  }
  return false;
}

function conditionSupport(need, fact, entity) {
  // A "do not modify the device" constraint is answered by a procedure fact
  // that names the read-only flag, even though the fact is not phrased as an
  // if/when condition. The shared command is the binding.
  const readOnlyConstraint = /(不要修改|只读|read-only|不改动)/i.test(String(need?.question ?? "")) &&
    /(只读|read-only|--read-only|避免修改|不修改)/i.test(String(fact?.statement ?? "")) &&
    (fact?.answersGap ?? []).includes("procedure");
  if (readOnlyConstraint && entityIn(fact.statement, entity)) return true;
  if (isLimitationQuestion(need) && limitationSupport(need, fact, entity)) return true;
  const wanted = (need?.structure?.conditions ?? []).map((c) => normalizeSpace(c).toLowerCase()).filter(Boolean);
  const actual = (fact?.conditions ?? []).map((c) => normalizeSpace(c).toLowerCase()).filter(Boolean);
  if (wanted.length && actual.length) {
    if (actual.some((a) => wanted.some((w) => a === w || a.includes(w) || w.includes(a)))) return true;
  }
  for (const c of clauses(fact.statement)) {
    if (negatedGap(c, "condition")) continue;
    if (clauseBound(need, fact, entity, c) && COND.test(c)) return true;
  }
  return false;
}

function failureSupport(need, fact, entity) {
  for (const c of clauses(fact.statement)) {
    if (negatedGap(c, "failure_cause")) continue;
    if (entityIn(c, entity) && FAIL.test(c) && CAUSE.test(c)) return true;
    if (entityIn(c, entity) && /(port_held|占用|独占|access is denied|拒绝访问|denied|permission)/i.test(c)) return true;
  }
  return false;
}

function counterSupport(need, fact, entity) {
  for (const c of clauses(fact.statement)) {
    if (negatedGap(c, "counterexample")) continue;
    if (clauseBound(need, fact, entity, c) && COUNTER.test(c)) return true;
  }
  return false;
}

function definitionSupport(need, fact, entity) {
  const text = normalizeSpace(fact.statement ?? "");
  const asksCalculation = /(如何计算|怎么计算|计算方式|计算公式|如何算|怎么算|公式|算法)/.test(String(need?.question ?? ""));
  for (const c of clauses(fact.statement)) {
    if (negatedGap(c, "definition")) continue;
    if (clauseBound(need, fact, entity, c) && DEF.test(c)) return true;
    // "X 如何计算" is answered by a bound formula/expression, not only by the
    // literal words "定义为". Require both the focus entity and a syntactic
    // formula/assignment so a nearby numeric fact is not accepted.
    if (asksCalculation && entityIn(text, entity) &&
        /[A-Za-z_][A-Za-z0-9_.-]*\s*(?:=|:：)\s*[^，。；]{1,80}/.test(c) &&
        /(?:=|ceil\s*\(|floor\s*\(|\bmax\s*\(|\bmin\s*\(|\d\s*[+*/\-]\s*\d)/i.test(c)) return true;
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
  const wanted = (need?.effectiveScopeUris?.length ? need.effectiveScopeUris : [need?.scopeUri]).filter(Boolean);
  const actual = fact?.scopeUri;
  if (!wanted.length || !actual) return true;
  const b = String(actual);
  const nb = b.endsWith("/") ? b : b + "/";
  return wanted.some((scope) => {
    if (!scope) return false;
    const a = String(scope).endsWith("/") ? String(scope) : String(scope) + "/";
    return b === scope || nb.startsWith(a);
  });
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
  if (!assertionUsable(fact.assertionType ?? "assertion", need)) return { ok: false, reason: "non_assertion_fact", entity, assertionType: fact.assertionType ?? null };
  const text = normalizeSpace(fact.statement ?? "");
  if (!entityMatches(text, entity)) return { ok: false, reason: "entity_mismatch", entity };
  // D-100: a fact that explicitly names a different component cannot answer a
  // question about this component, even if the attribute name and value match.
  // Unknown ownership is not a mismatch; it is reported and left to selection.
  const owner = ownerRelation(needSemantics(need), factSemantics(fact));
  if (owner.status === "mismatch") return { ok: false, reason: "owner_mismatch", entity, owner };
  const premiseQuestion = /(MVP|V0\.1|V1\.0|版本划分|划分)/i.test(need.question ?? "");
  if (allowPremiseCorrection && premiseQuestion && PREMISE.test(text)) {
    return { ok: true, reason: null, method: "premise_correction", entity };
  }
  if (!gapSupport(need, fact, entity)) {
    return { ok: false, reason: "attribute_gap_mismatch", entity };
  }
  return { ok: true, reason: null, method: "grounded:" + (need.gap?.type ?? "unknown"), entity };
}