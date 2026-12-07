import { normalizeSpace } from "../util/text.mjs";

// A statement can report a current value, a past value, or a transition between
// two values. "初始 max_tokens: 4096 ... 提高到 16384" is one assertion with a
// before role and an after role; treating 4096 as the current value turns a
// change record into a false current conflict. This module keeps the roles
// explicit without knowing any particular attribute or fact id.
const CHANGE_PAIR = /(?:从\s*)?(-?\d+(?:\.\d+)?)\s*(?:→|->|改为|调整为|调整到|降到|提高到|更新为|降为|升为|改到|变为|变成)\s*(-?\d+(?:\.\d+)?)/g;
const CHANGE_ONLY = /(?:提高到|调整为|调整到|改为|改到|降到|降为|升为|更新为|变为|变成)\s*(-?\d+(?:\.\d+)?)/g;
const DIRECT = /([A-Za-z_][A-Za-z0-9_.-]{1,})\s*(?:的)?\s*(?:当前|旧|历史|实际|默认|建议|此前|原来)?\s*(?:值)?\s*(?:为|是|=|:|：|设为|设置为|改为|调整为|调整到|设置为)\s*(-?\d+(?:\.\d+)?)/g;
const ATTR_LEAD = /([A-Za-z_][A-Za-z0-9_.-]{1,})\s*(?:的)?\s*(?:当前|旧|历史|实际|默认|建议|此前|原来)?\s*(?:值)?\s*(?:曾)?\s*(?:从)?\s*$/;

const UNIT_TAIL = /^\s*(毫秒|ms|秒|s|分钟|min|字符|字节|bytes?|chars?|token|tokens|MB|GB|%)/i;

function unitAfter(text, index) {
  const m = String(text ?? "").slice(index).match(UNIT_TAIL);
  return m ? m[1].toLowerCase() : null;
}

function segments(statement) {
  // Keep sentence boundaries: an attribute introduced in one sentence should
  // not silently absorb a later, unrelated sentence's transition.
  return String(statement ?? "").split(/(?<=[。；;\n])/).flatMap((sentence) =>
    sentence.split(/[，,]/).map((s) => s.trim()).filter(Boolean)
  );
}

/**
 * Extract numeric values with their role. Returns one record per observed
 * binding:
 *   { attribute, value, unit, role: "before"|"after"|"stated" }
 * "before" is only used when a later transition exists; callers that want the
 * current value should use currentValues().
 */
export function valueRoles(statement) {
  const text = normalizeSpace(statement ?? "").replace(/\x60/g, "");
  const out = [];
  for (const segment of segments(text)) {
    const found = [];
    for (const m of segment.matchAll(CHANGE_PAIR)) {
      const before = Number(m[1]);
      const after = Number(m[2]);
      const lead = segment.slice(0, m.index).match(ATTR_LEAD);
      found.push({ attribute: lead?.[1]?.toLowerCase() ?? null, value: before, unit: null, role: "before" });
      found.push({ attribute: lead?.[1]?.toLowerCase() ?? null, value: after, unit: unitAfter(segment, (m.index ?? 0) + m[0].length), role: "after" });
    }
    for (const m of segment.matchAll(CHANGE_ONLY)) {
      // The attribute may be the segment prefix ("max_tokens 提高到 ...") or
      // may have been introduced in an earlier comma clause of the same
      // sentence. Leave attribute null here; the caller carries it forward.
      const lead = segment.slice(0, m.index).match(ATTR_LEAD);
      found.push({ attribute: lead?.[1]?.toLowerCase() ?? null, value: Number(m[1]), unit: unitAfter(segment, (m.index ?? 0) + m[0].length), role: "after" });
    }
    for (const m of segment.matchAll(DIRECT)) {
      // A transition pair already recorded these numbers with roles. Avoid
      // adding a duplicate "stated" reading of the old side.
      const value = Number(m[2]);
      if (found.some((f) => f.value === value && f.role !== "stated")) continue;
      found.push({ attribute: m[1].toLowerCase(), value, unit: unitAfter(segment, (m.index ?? 0) + m[0].length), role: "stated" });
    }
    // "初始 max_tokens: 4096" followed by "提高到 16384" in the next clause:
    // carry the most recent explicit attribute to an attribute-less transition.
    const lastAttr = [...out, ...found].reverse().find((f) => f.attribute)?.attribute ?? null;
    for (const f of found) {
      if (f.attribute) continue;
      // A different Chinese label before the number ("重试 1 → 2") is not the
      // previous attribute; only an attribute-less transition ("提高到") may
      // inherit the sentence subject.
      const prefix = segment.slice(0, segment.indexOf(String(f.value)));
      const markerOnly = prefix.replace(/(?:从|提高到|调整为|调整到|改为|改到|降到|降为|升为|更新为|变为|变成)\s*/g, "").trim();
      if (/[\u4e00-\u9fff]/.test(markerOnly)) continue;
      f.attribute = lastAttr;
    }
    out.push(...found);
  }
  return out;
}

/** Current values by attribute. If a transition has an after role, the after
 * value is current; earlier/stated values are history for that attribute. */
export function currentValues(statement) {
  const all = valueRoles(statement);
  const byAttr = new Map();
  for (const item of all) {
    if (!item.attribute) continue;
    const list = byAttr.get(item.attribute) ?? [];
    list.push(item);
    byAttr.set(item.attribute, list);
  }
  const result = new Map();
  for (const [attribute, items] of byAttr) {
    const after = items.filter((x) => x.role === "after");
    const current = after.length ? [after[after.length - 1]] : items.filter((x) => x.role === "stated");
    result.set(attribute, current.map((x) => ({ value: x.value, unit: x.unit })));
  }
  return result;
}

export function currentValuesFor(statement, attribute) {
  const values = currentValues(statement).get(String(attribute ?? "").toLowerCase()) ?? [];
  return values.map((v) => v.value);
}