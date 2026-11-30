import { normalizeSpace } from "../util/text.mjs";

// Attribute names are not owners. Keep this list intentionally small and
// technical: owner inference must not turn every noun into a component.
const ATTR_WORDS = new Set([
  "max_concurrent", "max_tokens", "timeout", "file_chars", "batch", "topk",
  "top_k", "recallmaxtokens", "capturetoolmaxchars", "scorethreshold",
  "minrelevance", "maxiterations", "max_iterations", "committhreshold",
  "committokenthreshold", "max_loaded_models", "parallel_slots", "retries",
  "retry", "concurrency", "contextwindow", "context_window"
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
const MODEL_STOP = new Set(["bge", "bge-m3", "bge-m3-8k", "qwen", "qwen3", "qwen3.5", "deepseek", "gpt", "llama", "llama-server"]);

function words(text) {
  return [...String(text ?? "").matchAll(/[A-Za-z][A-Za-z0-9_.-]{2,}/g)].map((m) => m[0]);
}

function normOwner(value) {
  return String(value ?? "").trim().toLowerCase().replace(/[.。]+$/, "");
}

function isAttribute(word) {
  return ATTR_WORDS.has(String(word).toLowerCase());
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

function ownerCandidates(text) {
  const s = String(text ?? "");
  const out = [];
  // Namespaced attributes are the strongest explicit owner signal:
  // embedding.max_concurrent -> embedding.
  for (const m of s.matchAll(/([A-Za-z][A-Za-z0-9_-]{2,})\.[a-z_][a-z0-9_]*/g)) {
    if (!isAttribute(m[1]) && !isModel(m[1]) && !OWNER_STOP.has(m[1].toLowerCase())) out.push(normOwner(m[1]));
  }
  // Start of a clause, or a token followed by a component-ish particle.
  for (const m of s.matchAll(/(?:^|[，,；;。\n\s])([A-Za-z][A-Za-z0-9_.-]{2,})\s*(?:的|仍|已|实参|配置|服务|请求|并发|超时|模型|provider|是|为|在)/g)) {
    if (!isAttribute(m[1]) && !isModel(m[1]) && !OWNER_STOP.has(m[1].toLowerCase())) out.push(normOwner(m[1]));
  }
  return [...new Set(out)];
}

function attributeWords(text) {
  const out = [];
  for (const m of String(text ?? "").matchAll(/([A-Za-z_][A-Za-z0-9_.-]{2,})\s*(?:\/[\p{L}][\p{L}0-9_]*)?\s*(?:=|:|：)/gu)) {
    out.push(m[1].toLowerCase());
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

function lifecycleOf(fact, text) {
  const tags = (fact?.tags ?? []).join(" ").toLowerCase();
  if (/superseded|已废弃|已过时|已被取代|过期/.test(tags) || /superseded|已废弃|已过时|已被取代/.test(text)) return "superseded";
  if (/(→|->|改为|调整为|降到|提高到|更新为|降为|升为)/.test(text)) return "updated";
  if (/当前|现在|最新|仍为|仍使用/.test(text)) return "current";
  if (fact?.supersededBy || fact?.superseded_by) return "superseded";
  return "unknown";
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
  const owners = source ? [...statementOwners, source] : statementOwners;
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
