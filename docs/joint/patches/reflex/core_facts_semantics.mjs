import { normalizeSpace } from "../util/text.mjs";

// Attribute names are not owners. Keep this list intentionally small and
// technical: owner inference must not turn every noun into a component.
const ATTR_WORDS = new Set([
  "max_concurrent", "max_tokens", "timeout", "file_chars", "batch", "topk",
  "top_k", "recallmaxtokens", "capturetoolmaxchars", "scorethreshold",
  "minrelevance", "maxiterations", "max_iterations", "committhreshold",
  "committokenthreshold", "max_loaded_models", "parallel_slots", "retries",
  "retry", "concurrency", "contextwindow", "context_window",
  "capturemaxlength", "batch_size", "maxlength", "timeoutms", "maxtokens",
  "ratio", "size", "ttl", "batchsize", "max_input_tokens"
]);

const OWNER_STOP = new Set([
  "the", "and", "for", "with", "from", "http", "https", "json", "api", "url",
  "user", "agent", "system", "openviking", "dsh", "ov", "local", "global",
  "true", "false", "null", "error", "warning", "info", "default", "value",
  "values", "config", "configured", "observed", "current"
]);

const MODALITY = {
  observation: "observed",
  conclusion: "configured",
  decision: "decided",
  configuration: "configured",
  hypothesis: "hypothesized",
  reported: "reported",
  unknown: "unknown"
};

// Component hints are a bootstrap vocabulary. The durable owner vocabulary
// belongs in memory_ops (D-100); unknown tokens are not promoted to owners
// just because they appear before an attribute.
const COMPONENT_HINTS = new Set([
  "embedding", "vlm", "ollama", "openviking", "dsh", "semantic", "plugin-config",
  "fact-api", "memory-ops", "registry", "retrieval", "selector", "reflex",
  "proxy", "worker", "mcp", "llm", "model", "service", "client", "server",
  "collector", "extractor", "compaction", "session", "agent", "gateway"
]);
const NAMESPACED_OWNER_HINTS = new Set([
  "embedding", "vlm", "ollama", "openviking", "dsh", "plugin-config", "fact-api",
  "memory-ops", "registry", "reflex", "proxy", "worker", "mcp", "llm", "model",
  "service", "client", "server", "gateway"
]);
const MODEL_STOP = new Set(["bge", "bge-m3", "bge-m3-8k", "qwen", "qwen3", "qwen3.5", "deepseek", "gpt", "llama", "llama-server"]);

function words(text) {
  return [...String(text ?? "").matchAll(/[A-Za-z][A-Za-z0-9_.-]{2,}/g)].map((m) => m[0]);
}

function normOwner(value) {
  return String(value ?? "").trim().toLowerCase().replace(/[.。]+$/, "");
}

function isAttribute(word) {
  const w = String(word ?? "").toLowerCase();
  if (ATTR_WORDS.has(w)) return true;
  // Attribute-shaped identifiers (captureMaxLength, timeoutMs, batch_size) are
  // not component owners even when the durable vocabulary has not listed them.
  return /(?:length|tokens?|timeout|ms|ratio|ttl|threshold|concurrent|slots|chars|limit|count|size)$/.test(w);
}

function isModel(word) {
  const w = String(word ?? "").toLowerCase();
  return MODEL_STOP.has(w) || /^(bge|qwen|deepseek|gpt|llama)([-:.]|$)/.test(w);
}

function isComponent(word) {
  const w = String(word ?? "").toLowerCase();
  return COMPONENT_HINTS.has(w) || /(?:-|_)(?:config|service|server|client|api|proxy|worker|registry|gateway|plugin|store|index)$/.test(w);
}

// A topic file name can name the component a fact belongs to even when the
// sentence omits it: facts in dsh-plugin-config.md are about the DSH plugin,
// not about the surrounding project. Keep this narrow: only a known component
// prefix at the start of the basename contributes an owner.
function sourceOwner(fact) {
  const uri = String(fact?.sourceUri ?? "");
  const base = uri.split("/").pop()?.replace(/\.md$/i, "") ?? "";
  const m = base.match(/^(dsh|openviking|ollama)(?:[-_]|$)/i);
  return m ? m[1].toLowerCase() : null;
}

// Chinese location words are a small bootstrap vocabulary for the same owner
// relation: "配置文件中" and "配置项" both name the config surface, while a
// runtime observation names the service. Unknown nouns are not promoted.
function chineseOwner(text) {
  const s = String(text ?? "");
  if (/配置文件(?:中|里|的)?|配置项/.test(s)) return "config";
  return null;
}

function ownerCandidates(text) {
  const s = String(text ?? "");
  const out = [];
  // Namespaced attributes are the strongest explicit owner signal:
  // embedding.max_concurrent -> embedding.
  for (const m of s.matchAll(/([A-Za-z][A-Za-z0-9_-]{2,})\.([a-z_][a-z0-9_]*)/g)) {
    // A module-qualified config key such as retrieval.recall_intent_timeout_s
    // is an attribute, not an owner. Only a known attribute suffix or a strong
    // component prefix turns the namespace into an owner.
    if (!isAttribute(m[2]) && !NAMESPACED_OWNER_HINTS.has(m[1].toLowerCase())) continue;
    if (!isAttribute(m[1]) && !isModel(m[1]) && !OWNER_STOP.has(m[1].toLowerCase()) && isComponent(m[1])) out.push(normOwner(m[1]));
  }
  // Start of a clause, or a token followed by a component-ish particle.
  for (const m of s.matchAll(/(?:^|[，,；;。\n\s])([A-Za-z][A-Za-z0-9_.-]{2,})\s*(?:的|仍|已|实参|配置|服务|请求|并发|超时|模型|provider|是|为|在)/g)) {
    if (!isAttribute(m[1]) && !isModel(m[1]) && !OWNER_STOP.has(m[1].toLowerCase()) && isComponent(m[1])) out.push(normOwner(m[1]));
  }
  return [...new Set(out)];
}

function attributeWords(text) {
  const out = [];
  const source = String(text ?? "");
  for (const m of source.matchAll(/([A-Za-z_][A-Za-z0-9_.-]{2,})\s*(?:\/[\p{L}][\p{L}0-9_]*)?\s*(?:=|:|：)/gu)) {
    out.push(m[1].toLowerCase());
  }
  // Chinese facts commonly state a value as "X 的 timeout 为 300" or "建议将
  // max_concurrent 调整为 8". Only attribute-shaped tokens qualify, so an
  // owner before "是" is not mistaken for an attribute.
  for (const m of source.matchAll(/([A-Za-z_][A-Za-z0-9_.-]{2,})\s*(?:的)?\s*(?:当前|历史|旧|实际|默认|建议)?\s*(?:值)?\s*(?:为|是|写为|调整为|设为|设置为|改为|曾为)\s*/g)) {
    if (isAttribute(m[1])) out.push(m[1].toLowerCase());
  }
  return [...new Set(out)];
}

function unitOf(text) {
  const s = String(text ?? "");
  if (/(毫秒|\bms\b)/i.test(s)) return "milliseconds";
  if (/(秒|\bsec(?:ond)?s?\b|\bs\b)/i.test(s)) return "seconds";
  if (/(分钟|\bmin(?:ute)?s?\b)/i.test(s)) return "minutes";
  if (/(字节|\bbytes?\b|\bchars?\b|字符)/i.test(s)) return "bytes";
  if (/(token|tokens)/i.test(s)) return "tokens";
  return null;
}

/**
 * Unit attached to the specific attribute occurrence, not to the whole fact.
 * A multi-key configuration fact mentions tokens, seconds and chars in the
 * same sentence; the fact-level unit is then the wrong evidence for one key.
 * Only clauses that actually mention the entity/attribute contribute a unit.
 */
export function unitForEntity(text, entity) {
  const s = String(text ?? "");
  const lower = s.toLowerCase();
  const needle = String(entity ?? "").trim().toLowerCase();
  if (!needle) return null;
  const boundaries = [];
  for (const m of s.matchAll(/[，,；;。\n、]/g)) boundaries.push(m.index);
  const at = [];
  let from = 0;
  while (true) {
    const idx = lower.indexOf(needle, from);
    if (idx < 0) break;
    at.push(idx);
    from = idx + needle.length;
  }
  for (const idx of at) {
    const start = boundaries.filter((b) => b < idx).pop() ?? -1;
    const end = boundaries.find((b) => b > idx) ?? s.length;
    // Keep the window narrow: the value and its unit follow the key, but a
    // neighbouring key in the same list (separated by 、) must not leak its unit.
    const window = s.slice(start + 1, end);
    const u = unitOf(window);
    if (u) return u;
  }
  return null;
}

function lifecycleOf(fact, text) {
  const declared = String(fact?.lifecycleStatus ?? fact?.lifecycle_status ?? "").toLowerCase();
  if (declared) return declared;
  const tags = (fact?.tags ?? []).join(" ").toLowerCase();
  if (/superseded|已废弃|已过时|已被取代|过期/.test(tags) || /superseded|已废弃|已过时|已被取代/.test(text)) return "superseded";
  // A change record is history even when the final value is still in force:
  // "初始 4096，提高到 16384" must not be read as a current-state assertion.
  // Conversely, "当前 ... 属后续状态" is a current readback with a transition
  // note, so the historical marker must be specific, not the bare word 后续.
  if (/(历史配置|历史状态|历史结论|历史决策|历史建议|历史策略|初始|曾为|曾经|此前|当时|旧版本|旧值|原来)/.test(text)) return "historical";
  if (/(→|->|改为|调整为|降到|提高到|更新为|降为|升为)/.test(text)) return "updated";
  if (/当前|现在|最新|仍为|仍使用/.test(text)) return "current";
  if (fact?.supersededBy || fact?.superseded_by) return "superseded";
  return "unknown";
}

const CURRENT_USE = new Set(["current", "active", "validated"]);
const NON_CURRENT_USE = new Set(["updated", "historical", "superseded", "outdated", "retired", "expired", "invalid", "revoked"]);

/** Whether a fact is eligible to be read as the current state. Unknown stays
 * null: absence of a lifecycle marker is not evidence of currentness. */
export function currentUseOf(lifecycle) {
  const status = String(lifecycle ?? "").toLowerCase();
  if (CURRENT_USE.has(status)) return true;
  if (NON_CURRENT_USE.has(status)) return false;
  return null;
}

/** Explicit current-use eligibility from Memory Ops fields, if present.
 *  Absence stays null: lifecycle alone never grants trusted current use. */
export function trustedCurrentUseOf(fact) {
  const raw = fact?.currentUseEligible ?? fact?.current_use_eligible ??
    fact?.authority?.currentUse ?? fact?.authority?.current_use ?? null;
  if (raw === true || raw === "true" || raw === "eligible") return true;
  if (raw === false || raw === "false" || raw === "ineligible") return false;
  return null;
}

function modalityOf(fact, text = "") {
  const statement = String(text ?? "");
  // Explicit advice in the statement outranks the coarse evidence level: a
  // "用户建议 0.45" decision is a recommendation, not merely a reported value.
  if (/建议|应设|应该|应当|推荐/.test(statement)) return "recommended";
  const level = String(fact?.evidenceLevel ?? fact?.evidence_level ?? "").toLowerCase();
  if (MODALITY[level]) return MODALITY[level];
  const tags = (fact?.tags ?? []).join(" ").toLowerCase();
  if (/用户要求|用户决定|决策/.test(tags)) return "decided";
  if (/假设|推测|可能/.test(tags)) return "hypothesized";
  if (/建议/.test(tags)) return "recommended";
  if (/观察|实测|日志/.test(tags)) return "observed";
  return "unknown";
}

/** What modality does the question ask for? Null means the question did not say. */
export function desiredModality(need) {
  const q = normalizeSpace(need?.question ?? "");
  // "max_concurrent 应该设为 10 吗" is a yes/no check, not a request for a
  // recommendation. Treating it as recommended makes the selector prefer a
  // generic advice fact over the fact that answers the question.
  if (/吗\s*[？?]?\s*$/.test(q)) return null;
  if (/应设|应该|应当|建议|推荐|应为|设为/.test(q)) return "recommended";
  return null;
}

/**
 * Derive the proposed fact-semantic projection (D-100). This is a read-only
 * projection; the Topic Markdown and memory_ops Registry remain authoritative.
 * Unknown fields stay null instead of being guessed.
 */
export function factSemantics(fact) {
  const statement = normalizeSpace(fact?.statement ?? "");
  const explicitOwner = fact?.semantics?.owner ?? fact?.owner ?? fact?.component ?? null;
  const statementOwners = explicitOwner ? [normOwner(explicitOwner)] : ownerCandidates(statement);
  const source = statementOwners.length ? null : sourceOwner(fact);
  const chinese = chineseOwner(statement);
  const owners = [...statementOwners, ...(source ? [source] : []), ...(chinese ? [chinese] : [])];
  const attrs = attributeWords(statement);
  const conflict = owners.length > 1;
  return {
    subject: fact?.semantics?.subject ?? fact?.subject ?? null,
    owner: explicitOwner ? normOwner(explicitOwner) : (owners.length === 1 ? owners[0] : null),
    component: explicitOwner ? normOwner(explicitOwner) : (owners.length === 1 ? owners[0] : null),
    owners,
    ownerAmbiguous: conflict,
    attribute: attrs[0] ?? fact?.semantics?.attribute ?? null,
    attributes: attrs,
    values: [...statement.matchAll(/([A-Za-z_][A-Za-z0-9_.-]{2,})\s*(?:=|:|：)\s*(-?\d+(?:\.\d+)?)/g)].map((m) => ({ attribute: m[1].toLowerCase(), value: Number(m[2]) })),
    unit: unitOf(statement),
    modality: modalityOf(fact, statement),
    lifecycle: lifecycleOf(fact, statement),
    // Backward-compatible ranking signal: lifecycle eligibility only.  It is
    // NOT a claim that the fact is currently trustworthy or authoritative.
    lifecycleEligibility: currentUseOf(lifecycleOf(fact, statement)),
    currentUse: currentUseOf(lifecycleOf(fact, statement)),
    currentUseContract: "lifecycle_eligibility_only",
    trustedCurrentUse: trustedCurrentUseOf(fact),
    currentUseBasis: {
      lifecycle: lifecycleOf(fact, statement),
      sourceFreshness: fact?.sourceFreshness ?? fact?.source_freshness ?? fact?.freshness ?? null,
      semanticSupport: fact?.semanticSupport ?? fact?.semantic_support ?? null,
      epistemicStatus: fact?.epistemicStatus ?? fact?.epistemic_status ?? fact?.evidenceLevel ?? fact?.evidence_level ?? null,
      authority: fact?.authorityStatus ?? fact?.authority_status ?? fact?.authority?.status ?? null,
      eligibilitySource: trustedCurrentUseOf(fact) === null ? "unknown" : "memory_ops_field"
    },
    evidence: fact?.evidenceLevel ?? fact?.evidence_level ?? null,
    sourceRevision: fact?.revision ?? fact?.sourceRevision ?? null,
    conditions: Array.isArray(fact?.conditions) ? fact.conditions : [],
    knownFields: {
      owner: owners.length > 0,
      attribute: attrs.length > 0,
      unit: unitOf(statement) !== null,
      lifecycle: lifecycleOf(fact, statement) !== "unknown"
    }
  };
}

/** Extract the component/owner the question explicitly asks about. */
export function needSemantics(need) {
  const question = normalizeSpace(need?.question ?? "");
  const attrs = [...(need?.entities ?? []), ...attributeWords(question)]
    .map((v) => String(v ?? "").trim())
    .filter((v) => v && /^[A-Za-z_][A-Za-z0-9_.-]{2,}$/.test(v))
    .map((v) => v.toLowerCase());
  const owners = [];
  // Explicit possessive: "embedding 的 max_concurrent".
  for (const m of question.matchAll(/([A-Za-z][A-Za-z0-9_.-]{2,})\s*的\s*[A-Za-z_][A-Za-z0-9_.-]{2,}/g)) {
    if (isComponent(m[1]) && !isAttribute(m[1]) && !isModel(m[1])) owners.push(normOwner(m[1]));
  }
  // Leading subject followed by a component-ish predicate: "Ollama 请求超时".
  const leading = question.match(/^\s*([A-Za-z][A-Za-z0-9_.-]{2,})\s*(?:最多|至少|能|可以|会|请求|服务|配置|超时|并发|实参|模型|仍|已|的)/);
  if (leading && isComponent(leading[1])) owners.push(normOwner(leading[1]));
  // Parenthesized attribute: "Ollama ...（max_concurrent）".
  const paren = question.match(/^\s*([A-Za-z][A-Za-z0-9_.-]{2,})[^（(]{0,60}[（(]\s*[A-Za-z_][A-Za-z0-9_.-]{2,}\s*[）)]/);
  if (paren && isComponent(paren[1])) owners.push(normOwner(paren[1]));
  const chinese = chineseOwner(question);
  if (chinese) owners.push(chinese);
  const unique = [...new Set(owners)];
  return {
    owner: unique.length === 1 ? unique[0] : null,
    owners: unique,
    ownerAmbiguous: unique.length > 1,
    attributes: [...new Set(attrs)],
    unit: unitOf(question),
    desiredModality: desiredModality(need)
  };
}

/**
 * Compare what the question asks about with what the fact explicitly says.
 * Unknown stays unknown: a fact with no explicit owner is not a mismatch, but
 * it is also not evidence that the owner is correct.
 */
export function ownerRelation(needSem, factSem) {
  const wanted = needSem?.owners ?? [];
  const actual = factSem?.owners ?? [];
  if (!wanted.length) return { status: "unknown_need", wanted, actual };
  if (!actual.length) return { status: "unknown_fact", wanted, actual };
  if (wanted.some((w) => actual.includes(w))) return { status: "match", wanted, actual };
  if (actual.length > 1 || wanted.length > 1) return { status: "ambiguous", wanted, actual };
  return { status: "mismatch", wanted, actual };
}
