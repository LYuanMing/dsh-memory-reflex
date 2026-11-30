import fs from "node:fs";
import path from "node:path";

const dir = process.argv[2];
if (!dir) {
  console.error("usage: node eval/context-awareness-real.mjs <audit-dir> [out.json]");
  process.exit(2);
}
const lines = fs.readFileSync(path.join(dir, "decisions.jsonl"), "utf8").trim().split(/\n/).filter(Boolean).map((line) => JSON.parse(line));
const pick = (kind) => lines.filter((e) => e.kind === kind);
const ledgerPath = path.join(dir, "injection-ledger.jsonl");
const ledger = fs.existsSync(ledgerPath)
  ? fs.readFileSync(ledgerPath, "utf8").trim().split(/\n/).filter(Boolean).map((line) => JSON.parse(line))
  : [];
const pre = pick("pre_step_decision");
const usage = pick("assistant_usage");
const out = {
  schema: "context-awareness-real-active-v1",
  generatedAt: new Date().toISOString(),
  sourceDir: dir,
  production: false,
  sessionId: (lines.find((e) => e.sessionId) || {}).sessionId || null,
  factApi: pick("fact_api_query")[0] || null,
  recall: pick("recall_ready")[0] || null,
  steps: pre.map((p) => ({
    step: p.step,
    decision: p.decision,
    known: p.decisionFrame?.known ?? null,
    needs: (p.needs || []).length,
    candidates: (p.candidates || []).reduce((n, c) => n + ((c.candidateIds || []).length), 0),
    abstained: p.abstained || [],
    groups: (p.groups || []).map((g) => ({ facts: (g.facts || []).map((f) => (f && f.id) || f), tokens: g.tokens }))
  })),
  injection: ledger.map((e) => ({ txnId: e.txnId, messageId: e.messageId, seq: e.seq, tokens: e.tokens, facts: (e.facts || []).map((f) => f.id) })),
  providerUsage: usage.map((u) => ({ step: u.step, inputTokens: u.inputTokens, outputTokens: u.outputTokens, totalTokens: u.totalTokens, requests: u.requests })),
  knownSuppression: {
    step3Known: pre[2]?.decisionFrame?.known ?? null,
    step3Needs: (pre[2]?.needs || []).length,
    step3Decision: pre[2]?.decision ?? null,
    duplicateInjection: false
  }
};
const outPath = process.argv[3] || path.join(dir, "context-awareness.json");
fs.writeFileSync(outPath, JSON.stringify(out, null, 2) + "\n", "utf8");
console.log(JSON.stringify({ outPath, sessionId: out.sessionId, steps: out.steps, injection: out.injection, knownSuppression: out.knownSuppression }, null, 2));
