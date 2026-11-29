import { resolve, dirname, join } from "node:path";
import { writeFileSync, mkdirSync, readdirSync, existsSync, statSync } from "node:fs";
import { parseJsonl } from "../core/observability/metrics.mjs";
import { computeShadowMetrics, renderShadowMetricsMarkdown } from "../core/observability/shadow.mjs";

// Usage: node tools/shadow-metrics.mjs [auditDir=state/audit] [outJson] [outMd] [--since ISO]
const args = process.argv.slice(2);
let since = null;
const positional = [];
for (let i = 0; i < args.length; i += 1) {
  if (args[i] === "--since") since = args[++i];
  else if (!args[i].startsWith("--")) positional.push(args[i]);
}
const [auditDir = "state/audit", outJson = "eval/review/shadow-metrics.json", outMd = "eval/review/shadow-metrics.md"] = positional;
const base = resolve(auditDir);
const baseIsFile = existsSync(base) && statSync(base).isFile();
const loadFile = (path) => { try { return parseJsonl(path); } catch { return []; } };
// A long-running desktop rotates decisions.jsonl at 8 MB; read every segment
// so the metrics window does not shrink at each rotation.
const decisionFiles = baseIsFile
  ? [base]
  : readdirSync(base).filter((name) => name === "decisions.jsonl" || name.startsWith("decisions.jsonl.")).sort().map((name) => join(base, name));
let decisions = decisionFiles.flatMap(loadFile);
const ledger = baseIsFile ? [] : loadFile(join(base, "injection-ledger.jsonl"));
if (since != null) {
  const cutoff = Date.parse(since);
  if (Number.isNaN(cutoff)) throw new Error("invalid --since timestamp: " + since);
  decisions = decisions.filter((entry) => entry?.ts && Date.parse(entry.ts) >= cutoff);
}
const metrics = computeShadowMetrics({ decisions, ledger });
const generatedAt = new Date().toISOString();
const payload = { generatedAt, auditDir: base.replaceAll("\\", "/"), ...metrics };
for (const [path, body] of [[outJson, JSON.stringify(payload, null, 2) + "\n"], [outMd, renderShadowMetricsMarkdown(metrics, { generatedAt })]]) {
  mkdirSync(dirname(resolve(path)), { recursive: true });
  writeFileSync(resolve(path), body);
}
console.log(JSON.stringify({ window: metrics.window, toolTriggered: metrics.needs.toolTriggered, onTime: metrics.onTime.rate, latency: metrics.latency }));
