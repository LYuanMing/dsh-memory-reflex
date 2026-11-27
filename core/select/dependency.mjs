const REQUIRED = new Set(["required_condition", "required_definition", "required_version", "required_exception"]);
const OPTIONAL = new Set(["supporting_evidence", "optional_background"]);

/**
 * Dependency closure over complete fact groups. Missing required dependencies
 * reject the whole group regardless of need.blocking; supporting evidence may be
 * absent but raises risk (D-003 / §10.4).
 */
export function closeDependencies({ seeds, graph, resolve = null, maxFacts = 8 }) {
  graph?.relink?.();
  const facts = [];
  const seen = new Set();
  const missingRequired = [];
  const missingOptional = [];
  const stack = [];
  for (const f of seeds) for (const r of f.requires ?? []) stack.push({ owner: f.id, id: r.id, kind: r.kind });
  while (stack.length) {
    const { id, kind } = stack.pop();
    if (seen.has(id)) continue;
    const dep = graph?.get?.(id) ?? (resolve ? resolve(id) : null);
    if (!dep) {
      if (OPTIONAL.has(kind)) missingOptional.push(id);
      else if (REQUIRED.has(kind)) missingRequired.push(id);
      continue;
    }
    seen.add(id);
    facts.push(dep);
    for (const r of dep.requires ?? []) stack.push({ owner: dep.id, id: r.id, kind: r.kind });
    if (facts.length > maxFacts) {
      return { ok: false, reason: "closure_over_budget", facts: [...seeds, ...facts], missingRequired, missingOptional };
    }
  }
  if (missingRequired.length) {
    return { ok: false, reason: "missing_required_dependency", facts: [...seeds, ...facts], missingRequired, missingOptional };
  }
  return { ok: true, facts: [...seeds, ...facts], missingRequired: [], missingOptional, complete: missingOptional.length === 0 };
}
