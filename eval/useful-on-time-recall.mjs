import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const root = process.cwd();
const cases = JSON.parse(fs.readFileSync(path.join(root, "eval/task-performance-heldout.json"), "utf8")).cases;
const specs = [
  { arm: "G1", tag: "g1", file: "eval/results/task-performance-heldout-g1-20261203.json" },
  { arm: "G2", tag: "g2", file: "eval/results/task-performance-heldout-g2-20261203.json" },
  { arm: "G3", tag: "g3", file: "eval/results/task-performance-heldout-g3-20261203.json" },
];
const numbers = (s) => String(s ?? "").replace(/,/g, "").match(/-?\d+(?:\.\d+)?/g)?.map(Number) ?? [];
const norm = (s) => String(s ?? "").toLowerCase().replace(/[\s，,。；;：:（）()\[\]"']/g, "");

function readJsonl(p) {
  if (!fs.existsSync(p)) return [];
  return fs.readFileSync(p, "utf8").trim().split(/\r?\n/).filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
}

function containsExpected(statement, expected) {
  const want = numbers(expected);
  const got = numbers(statement);
  if (want.length && want.every((n) => got.includes(n))) return true;
  return norm(statement).includes(norm(expected));
}

const rows = [];
for (const spec of specs) {
  const result = JSON.parse(fs.readFileSync(path.join(root, spec.file), "utf8"));
  for (const row of result.results) {
    const task = cases.find((c) => c.id === row.task);
    const dir = path.join(root, "_work", "task-performance", "reflex-" + row.task + "-" + spec.tag);
    const decisions = readJsonl(path.join(dir, "decisions.jsonl"));
    const ledger = readJsonl(path.join(dir, "injection-ledger.jsonl"));
    const sessionLedger = ledger.filter((e) => !row.sessionId || e.sessionId === row.sessionId);
    const injectDecisions = decisions.filter((d) => d.kind === "pre_step_decision" && d.sessionId === row.sessionId && d.decision === "inject");
    const usages = decisions.filter((d) => d.kind === "assistant_usage" && d.sessionId === row.sessionId);
    let best = null;
    for (const e of sessionLedger) {
      const statement = (e.facts ?? []).map((f) => f.statement).join("\n");
      const usage = usages.find((u) => u.ts >= e.ts);
      const useful = containsExpected(statement, task.expected);
      const onTime = Boolean(usage) && e.ts <= usage.ts;
      const candidate = { task: row.task, arm: spec.arm, outcome: row.outcome, sessionId: row.sessionId, seq: e.seq ?? null, step: e.step ?? null, tokens: e.tokens ?? null, statement, useful, onTime, usageStep: usage?.step ?? null, usageTs: usage?.ts ?? null, ledgerTs: e.ts, decisionStep: injectDecisions[0]?.step ?? null, decisionTs: injectDecisions[0]?.ts ?? null };
      if (!best || (candidate.useful && !best.useful) || (candidate.useful === best.useful && candidate.onTime && !best.onTime)) best = candidate;
    }
    rows.push(best ?? { task: row.task, arm: spec.arm, outcome: row.outcome, sessionId: row.sessionId, seq: null, tokens: null, useful: false, onTime: false, missing: true });
  }
}
const arms = {};
for (const spec of specs) {
  const list = rows.filter((r) => r.arm === spec.arm);
  const decided = list.filter((r) => !r.missing);
  const useful = decided.filter((r) => r.useful).length;
  const usefulOnTime = decided.filter((r) => r.useful && r.onTime).length;
  arms[spec.arm] = {
    tasks: list.length, injections: decided.length, useful, usefulOnTime,
    usefulOTR: decided.length ? usefulOnTime / decided.length : null,
    missing: list.filter((r) => r.missing).length,
    wrongFact: decided.filter((r) => !r.useful).length,
    late: decided.filter((r) => r.useful && !r.onTime).length,
    tokens: decided.reduce((n, r) => n + (r.tokens ?? 0), 0),
    rows: list,
  };
}
const summary = {
  arms,
  proxy: "ledger statement contains the expected value and the ledger commit precedes the next assistant_usage for the same session. The actual model request payload is not captured; this is a proxy for visibility before the next decision, not proof the model used it.",
  scope: "4 held-out config tasks x 3 config-level arms; E5 real-task pilot.",
};
const out = { schemaVersion: 1, kind: "useful-on-time-recall-v1", generatedAt: new Date().toISOString(), cases: "eval/task-performance-heldout.json", summary, rows };
const outJson = path.join(root, "eval/results/useful-on-time-recall.json");
const outMd = path.join(root, "eval/results/useful-on-time-recall.md");
fs.writeFileSync(outJson, JSON.stringify(out, null, 2) + "\n");
const md = ["# Useful on-time recall (E6)", "", "Proxy: ledger statement contains the expected value before the next assistant usage. Actual model request payload is not captured.", "", "| arm | injections | useful | useful on time | useful OTR | wrong fact | late | tokens |", "|---|---:|---:|---:|---:|---:|---:|---:|"];
for (const [arm, a] of Object.entries(arms)) md.push("| " + arm + " | " + a.injections + "/" + a.tasks + " | " + a.useful + " | " + a.usefulOnTime + " | " + (a.usefulOTR == null ? "n/a" : a.usefulOTR.toFixed(4)) + " | " + a.wrongFact + " | " + a.late + " | " + a.tokens + " |");
md.push("", "Four held-out configuration tasks; one injection per task; assistant_curated labels; not Task Success.");
fs.writeFileSync(outMd, md.join("\n"));
const bytes = fs.readFileSync(outJson);
console.log(JSON.stringify({ arms: Object.fromEntries(Object.entries(arms).map(([k, v]) => [k, { ...v, rows: undefined }])), sha256: crypto.createHash("sha256").update(bytes).digest("hex").toUpperCase(), bytes: bytes.length }, null, 2));
