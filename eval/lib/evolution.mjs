export function summarizeEvolution({ steps, checkpoints, digests, factChecks, identity, conflicts, deletions }) {
  const digestTotal = digests.length;
  const digestMatches = digests.filter((d) => d.match === true).length;
  const factTotal = factChecks.length;
  const factMatches = factChecks.filter((f) => f.actual === f.expected).length;
  const identityTotal = identity.reduce((n, row) => n + row.total, 0);
  const identityStable = identity.reduce((n, row) => n + row.stable, 0);
  const conflictTotal = conflicts.reduce((n, row) => n + row.total, 0);
  const conflictHit = conflicts.reduce((n, row) => n + row.hit, 0);
  const deletionTotal = deletions.length;
  const deletionHit = deletions.filter((d) => d.ok === true).length;
  return {
    steps,
    checkpoints: checkpoints.length,
    errors: steps.filter((s) => s.error).length,
    publications: steps.filter((s) => s.action === "published").length,
    unchangedActions: steps.filter((s) => s.action === "unchanged").length,
    digests: { total: digestTotal, matches: digestMatches, rate: digestTotal ? digestMatches / digestTotal : null },
    factCounts: { total: factTotal, matches: factMatches, rate: factTotal ? factMatches / factTotal : null },
    identity: { total: identityTotal, stable: identityStable, rate: identityTotal ? identityStable / identityTotal : null },
    conflicts: { total: conflictTotal, detected: conflictHit, rate: conflictTotal ? conflictHit / conflictTotal : null },
    deletions: { total: deletionTotal, absent: deletionHit, rate: deletionTotal ? deletionHit / deletionTotal : null }
  };
}

export function unchangedTexts(previous, current) {
  const out = [];
  for (const text of Object.keys(previous)) if (Object.hasOwn(current, text)) out.push(text);
  return out;
}
