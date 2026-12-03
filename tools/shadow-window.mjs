#!/usr/bin/env node
import { readFileSync, writeFileSync, existsSync, statSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

// Turn the shadow audit log into the evidence the release gate consumes.
// The gate must not treat "we ran shadow once" as "we observed for 14 days":
// days are elapsed wall-clock time between the first and last shadow decision.
export function summarizeShadowWindow(lines, { since = null, version = null } = {}) {
  const cutoff = since == null ? null : Date.parse(since);
  if (cutoff != null && Number.isNaN(cutoff)) throw new Error("invalid since timestamp: " + since);
  const decisions = [];
  const builds = [];
  for (const line of lines) {
    const text = String(line).trim();
    if (!text) continue;
    let entry;
    try {
      entry = JSON.parse(text);
    } catch {
      continue;
    }
    if (entry.kind === "agent_created" && entry.build?.fingerprint) {
      if (cutoff == null || Date.parse(entry.ts) >= cutoff) builds.push(entry.build);
    }
    // A shadow observation is any shadow-mode pre-step decision, not only the
    // subset where the algorithm would have injected. Counting only
    // shadow_decision made a long, correctly-abstaining shadow run look like a
    // zero-day window.
    const shadowStep = entry.kind === "pre_step_decision" && entry.mode === "shadow";
    if (entry.kind !== "shadow_decision" && !shadowStep) continue;
    decisions.push({
      at: entry.ts ?? null,
      sessionId: entry.sessionId ?? null,
      tokens: entry.tokens ?? null,
      needIds: entry.needIds ?? []
    });
  }
  const observedAll = decisions.filter((entry) => entry.at && !Number.isNaN(Date.parse(entry.at)));
  observedAll.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const observed = cutoff == null ? observedAll : observedAll.filter((entry) => Date.parse(entry.at) >= cutoff);
  const excludedBefore = observedAll.length - observed.length;
  const firstAt = observed[0]?.at ?? null;
  const lastAt = observed.at(-1)?.at ?? null;
  const spanMs = firstAt && lastAt ? Math.max(0, Date.parse(lastAt) - Date.parse(firstAt)) : 0;
  const sessions = new Set(observed.map((entry) => entry.sessionId).filter(Boolean));
  const runtimeFingerprints = [...new Set(builds.map((build) => build.fingerprint))];
  const pluginVersions = [...new Set(builds.map((build) => build.version).filter(Boolean))];
  return {
    observationDays: Number((spanMs / 86400000).toFixed(2)),
    decisions: observed.length,
    sessions: sessions.size,
    firstAt,
    lastAt,
    since: cutoff == null ? null : new Date(cutoff).toISOString(),
    codeVersion: version ?? null,
    runtimeFingerprint: runtimeFingerprints.length === 1 ? runtimeFingerprints[0] : null,
    runtimeFingerprints,
    pluginVersions,
    excludedBefore,
    generatedAt: new Date().toISOString(),
    source: "shadow_decision rows plus shadow-mode pre_step_decision rows; days are elapsed time, not calendar coverage"
  };
}

export function loadShadowWindow(paths, options = {}) {
  const lines = [];
  for (const path of paths) {
    if (!existsSync(path)) continue;
    lines.push(...readFileSync(path, "utf8").split(/\r?\n/));
  }
  return summarizeShadowWindow(lines, options);
}

export function expandLogPaths(paths) {
  const out = [];
  for (const path of paths) {
    const p = resolve(path);
    if (!existsSync(p)) continue;
    // Accept an audit directory (the desktop deployment) as well as a file.
    // A long-running desktop rotates decisions.jsonl at 8 MB, so a directory
    // must include rotated segments; reading only the live file would silently
    // shrink the observation window after every rotation.
    if (statSync(p).isDirectory()) {
      for (const name of readdirSync(p).filter((n) => n === "decisions.jsonl" || n.startsWith("decisions.jsonl.")).sort()) {
        out.push(join(p, name));
      }
    } else {
      out.push(p);
    }
  }
  return [...new Set(out)];
}

function main() {
  const args = process.argv.slice(2);
  const logs = [];
  let out = "eval/review/shadow-window.json";
  let since = null;
  let version = null;
  for (let index = 0; index < args.length; index += 1) {
    if (args[index] === "--log") logs.push(args[++index]);
    else if (args[index] === "--out") out = resolve(args[++index]);
    else if (args[index] === "--since") since = args[++index];
    else if (args[index] === "--version") version = args[++index];
    else if (!args[index].startsWith("--")) logs.push(args[index]);
  }
  if (!logs.length) logs.push("../_work/reflex-live-shadow/decisions.jsonl");
  const summary = loadShadowWindow(expandLogPaths(logs), { since, version });
  writeFileSync(out, JSON.stringify(summary, null, 2) + "\n");
  console.log(JSON.stringify(summary));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
