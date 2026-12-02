const PLATFORM_WORDS = { win32: /windows|win32|win10|win11/i, linux: /linux|ubuntu|debian/i, darwin: /macos|darwin|osx/i };
const HYPOTHETICAL = /(如果|若|假如|假设|是否|会不会|吗[？?]?)/;

function conditionSubjects(condition) {
  const text = String(condition ?? "");
  const tokens = text.match(/[A-Za-z][A-Za-z0-9_.-]{1,}|\d+\.\d+/g) ?? [];
  return [...new Set(tokens)].filter((t) => t.length >= 2).slice(0, 3);
}

/**
 * A condition is revoked when the current task states, as fact, that its
 * subject is not in use. Only explicit current-state negation counts; a
 * hypothetical ("如果没有启用 VLM") or a question keeps the condition.
 */
export function conditionRevoked(condition, taskText) {
  const task = String(taskText ?? "");
  if (!task || HYPOTHETICAL.test(task)) return false;
  for (const subject of conditionSubjects(condition)) {
    const re = new RegExp(subject.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi");
    for (const match of task.matchAll(re)) {
      const before = task.slice(Math.max(0, match.index - 10), match.index);
      const direct = new RegExp("(?:没有|没|未|不|不再|关闭|禁用|停用|关掉)\\s*(?:启用|使用|开启|打开|考虑|涉及)?\\s*$");
      if (direct.test(before)) return true;
    }
  }
  return false;
}

export function checkApplicability({ facts, runtimeFacts = {}, config }) {
  const risk = [];
  const kept = [];
  for (const fact of facts) {
    let rejected = null;
    for (const c of fact.conditions ?? []) {
      const text = String(c);
      for (const [platform, re] of Object.entries(PLATFORM_WORDS)) {
        if (re.test(text) && runtimeFacts.platform && runtimeFacts.platform !== platform) {
          rejected = `platform_mismatch:${platform}`;
        }
      }
      const vm = text.match(/\bv?(\d+)\.(\d+)(?:\.(\d+))?\b/);
      if (vm && runtimeFacts.version && !String(runtimeFacts.version).startsWith(`${vm[1]}.${vm[2]}`)) {
        rejected = "version_mismatch";
      }
      if (fact.scopeUri && runtimeFacts.scopeUri && fact.scopeUri !== runtimeFacts.scopeUri) {
        rejected = "scope_mismatch";
      }
      if (!rejected && conditionRevoked(text, runtimeFacts.taskText)) {
        rejected = "condition_negated";
      }
    }
    if (rejected) {
      risk.push({ id: fact.id, reason: rejected });
      continue;
    }
    const unknown = (fact.conditions ?? []).length > 0 && !runtimeFacts.platform && !runtimeFacts.version;
    if (unknown) risk.push({ id: fact.id, reason: "condition_unverified", penalty: config.select.unknownConditionPenalty });
    kept.push(fact);
  }
  return { ok: kept.length > 0, facts: kept, risk };
}
