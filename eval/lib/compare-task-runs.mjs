function norm(value) {
  return String(value ?? "").toLowerCase().replace(/[\s，,。；;：:（）()\[\]"'`]/g, "");
}

function keyOf(row) {
  return row.arm + "/" + row.task;
}

function index(rows) {
  const map = new Map();
  for (const row of rows ?? []) map.set(keyOf(row), row);
  return map;
}

/**
 * Compare two task-performance runs row by row.
 * An "outcome flip" is any change of the graded outcome; an answer change is
 * reported separately because two different wrong answers are both failures.
 */
export function compareTaskRuns(before, after) {
  const left = index(before?.results);
  const right = index(after?.results);
  const keys = [...new Set([...left.keys(), ...right.keys()])].sort();
  const arms = new Map();
  const flips = [];
  const answerChanges = [];
  let compared = 0;
  let sameOutcome = 0;
  let sameAnswer = 0;
  let missing = 0;
  for (const key of keys) {
    const [arm, task] = key.split("/");
    const b = left.get(key);
    const a = right.get(key);
    if (!b || !a) {
      missing += 1;
      continue;
    }
    compared += 1;
    const bucket = arms.get(arm) ?? { arm, compared: 0, sameOutcome: 0, sameAnswer: 0, flips: [], answerChanges: [] };
    arms.set(arm, bucket);
    bucket.compared += 1;
    if (b.outcome === a.outcome) {
      sameOutcome += 1;
      bucket.sameOutcome += 1;
    } else {
      const flip = { task, before: { outcome: b.outcome, answer: b.answer }, after: { outcome: a.outcome, answer: a.answer } };
      flips.push({ arm, ...flip });
      bucket.flips.push(flip);
    }
    if (norm(b.answer) === norm(a.answer)) {
      sameAnswer += 1;
      bucket.sameAnswer += 1;
    } else {
      const change = { task, before: b.answer, after: a.answer };
      answerChanges.push({ arm, ...change });
      bucket.answerChanges.push(change);
    }
  }
  return {
    compared,
    missing,
    sameOutcome,
    sameAnswer,
    outcomeAgreement: compared ? sameOutcome / compared : null,
    answerAgreement: compared ? sameAnswer / compared : null,
    arms: [...arms.values()].sort((x, y) => x.arm.localeCompare(y.arm)),
    flips,
    answerChanges
  };
}

export function renderCompareTaskRuns(report, meta = {}) {
  const lines = [];
  lines.push("# Task performance run comparison");
  lines.push("");
  if (meta.before || meta.after) lines.push("- before: " + (meta.before ?? "?") + "\n- after: " + (meta.after ?? "?"));
  lines.push("- compared rows: " + report.compared + " (missing " + report.missing + ")");
  lines.push("- outcome agreement: " + (report.outcomeAgreement === null ? "n/a" : report.outcomeAgreement.toFixed(4)));
  lines.push("- answer agreement: " + (report.answerAgreement === null ? "n/a" : report.answerAgreement.toFixed(4)));
  lines.push("");
  lines.push("| arm | compared | same outcome | same answer | flips |");
  lines.push("|---|---|---|---|---|");
  for (const arm of report.arms) {
    lines.push("| " + arm.arm + " | " + arm.compared + " | " + arm.sameOutcome + " | " + arm.sameAnswer + " | " + arm.flips.length + " |");
  }
  if (report.flips.length) {
    lines.push("");
    lines.push("## Outcome flips");
    for (const flip of report.flips) {
      lines.push("- " + flip.arm + " " + flip.task + ": " + flip.before.outcome + " -> " + flip.after.outcome + " (" + JSON.stringify(flip.before.answer) + " -> " + JSON.stringify(flip.after.answer) + ")");
    }
  }
  return lines.join("\n") + "\n";
}
