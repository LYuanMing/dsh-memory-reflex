const PLATFORM_WORDS = { win32: /windows|win32|win10|win11/i, linux: /linux|ubuntu|debian/i, darwin: /macos|darwin|osx/i };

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
