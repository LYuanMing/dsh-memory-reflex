import { resolve } from "node:path";
import { appendFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { computeMetrics, parseJsonl, renderMetricsMarkdown } from "../core/observability/metrics.mjs";

const [auditDir = "state/audit", outPath = ""] = process.argv.slice(2);
const base = resolve(auditDir);
const load = (name) => { try { return parseJsonl(resolve(base, name)); } catch { return []; } };
const metrics = computeMetrics({
  decisions: load("decisions.jsonl"),
  ledger: load("injection-ledger.jsonl"),
  feedback: load("feedback.jsonl")
});
const md = renderMetricsMarkdown(metrics);
if (outPath) {
  mkdirSync(dirname(resolve(outPath)), { recursive: true });
  appendFileSync(resolve(outPath), md);
}
console.log(JSON.stringify(metrics, null, 2));
