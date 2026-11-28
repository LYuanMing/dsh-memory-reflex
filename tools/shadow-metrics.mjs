import { resolve } from "node:path";
import { writeFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { parseJsonl } from "../core/observability/metrics.mjs";
import { computeShadowMetrics, renderShadowMetricsMarkdown } from "../core/observability/shadow.mjs";

// Usage: node tools/shadow-metrics.mjs [auditDir=state/audit] [outJson] [outMd]
const [auditDir = "state/audit", outJson = "eval/review/shadow-metrics.json", outMd = "eval/review/shadow-metrics.md"] = process.argv.slice(2);
const base = resolve(auditDir);
const load = (name) => { try { return parseJsonl(resolve(base, name)); } catch { return []; } };

const metrics = computeShadowMetrics({
  decisions: load("decisions.jsonl"),
  ledger: load("injection-ledger.jsonl")
});
const generatedAt = new Date().toISOString();
const payload = { generatedAt, auditDir: base.replaceAll("\\", "/"), ...metrics };
for (const [path, body] of [[outJson, JSON.stringify(payload, null, 2) + "\n"], [outMd, renderShadowMetricsMarkdown(metrics, { generatedAt })]]) {
  mkdirSync(dirname(resolve(path)), { recursive: true });
  writeFileSync(resolve(path), body);
}
console.log(JSON.stringify({ window: metrics.window, toolTriggered: metrics.needs.toolTriggered, onTime: metrics.onTime.rate, latency: metrics.latency }));
