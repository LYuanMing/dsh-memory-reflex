
import fs from "node:fs";
import path from "node:path";
import { summarizeEpisodes } from "./lib/delivery-metrics.mjs";

const SHADOW_DEFAULT = "D:/OpenVikingData/_work/reflex-shadow-window/audit";
const ACTIVE_DEFAULTS = [
  "D:/OpenVikingData/_work/reflex-live-active",
  "D:/OpenVikingData/_work/reflex-tool-positive",
  "D:/OpenVikingData/_work/reflex-ollama-task",
  "D:/OpenVikingData/_work/reflex-context-state",
  "D:/OpenVikingData/_work/reflex-compact-awareness"
];

function arg(name, fallback = null) {
  const i = process.argv.indexOf("--" + name);
  return i >= 0 ? process.argv[i + 1] : fallback;
}
function args(name) {
  const out = [];
  process.argv.forEach((v, i) => { if (v === "--" + name) out.push(process.argv[i + 1]); });
  return out;
}

const since = arg("since", "2026-11-29T11:12:08.000Z");
const shadowDir = arg("shadow-dir", SHADOW_DEFAULT);
const activeDirs = args("active-dir").length ? args("active-dir") : ACTIVE_DEFAULTS;
const outJson = arg("out", "eval/results/runtime-delivery.json");
const outMd = outJson.replace(/\.json$/, ".md");

function readLines(dir) {
  if (!fs.existsSync(dir)) return [];
  const files = fs.readdirSync(dir).filter((n) => n === "decisions.jsonl" || n.startsWith("decisions.jsonl.")).sort();
  const lines = [];
  for (const f of files) {
    const p = path.join(dir, f);
    if (!fs.statSync(p).isFile()) continue;
    for (const line of fs.readFileSync(p, "utf8").split("\n")) if (line.trim()) lines.push(line);
  }
  return lines;
}

function readJsonl(p) {
  if (!fs.existsSync(p)) return [];
  return fs.readFileSync(p, "utf8").split("\n").filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
}

function analyzeShadow(dir, sinceIso) {
  const lines = readLines(dir);
  const events = [];
  for (const line of lines) {
    let j; try { j = JSON.parse(line); } catch { continue; }
    if (!j.ts || j.ts < sinceIso) continue;
    if (["pre_step_decision", "need_admitted", "async_recall_ready", "recall_ready", "assistant_usage"].includes(j.kind)) events.push(j);
  }
  events.sort((a, b) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : 0));
  const sessions = new Map();
  const episodes = new Map();
  const usage = new Map();
  for (const e of events) {
    if (e.kind === "assistant_usage") {
      const list = usage.get(e.sessionId) ?? []; list.push(e); usage.set(e.sessionId, list); continue;
    }
    if (e.kind === "need_admitted") {
      if (!episodes.has(e.id)) episodes.set(e.id, { needId: e.id, sessionId: e.sessionId, kind: e.needKind, gap: e.gap, blocking: e.blocking, stimulus: e.stimulus, admittedTs: e.ts, admittedTurn: e.turn, admittedStep: e.step });
      continue;
    }
    if (e.kind === "async_recall_ready" || e.kind === "recall_ready") {
      const id = e.needId ?? e.need;
      if (!id) continue;
      const ep = episodes.get(id);
      if (ep) { ep.readyTs = ep.readyTs ? Math.min(ep.readyTs, e.ts) : e.ts; ep.readyStep = e.stepAtReady ?? ep.readyStep; ep.readyFacts = e.facts ?? ep.readyFacts; ep.readyRoute = e.route ?? ep.readyRoute; ep.readyDurationMs = e.durationMs ?? ep.readyDurationMs; }
      continue;
    }
    if (e.kind === "pre_step_decision") {
      const cand = new Map((e.candidates ?? []).map((c) => [c.need, c.candidateIds ?? []]));
      for (const n of e.needs ?? []) {
        let ep = episodes.get(n.id);
        if (!ep) {
          ep = { needId: n.id, sessionId: e.sessionId, kind: n.kind, gap: n.gap, blocking: n.blocking, stimulus: null, admittedTs: e.ts, admittedTurn: e.turn, admittedStep: e.step };
          episodes.set(n.id, ep);
        }
        if (!ep.firstDecisionTs) { ep.firstDecisionTs = e.ts; ep.firstDecisionTurn = e.turn; ep.firstDecisionStep = e.step; }
        const ids = cand.get(n.id) ?? [];
        if (ids.length && !ep.candidateTs) { ep.candidateTs = e.ts; ep.candidateStep = e.step; ep.candidateTurn = e.turn; ep.candidateCount = ids.length; }
        if (!ids.length) ep.emptyDecisions = (ep.emptyDecisions ?? 0) + 1;
      }
    }
  }
  for (const ep of episodes.values()) {
    ep.firstSeenTs = ep.admittedTs ?? ep.firstDecisionTs;
    ep.firstSeenStep = ep.admittedStep ?? ep.firstDecisionStep;
    ep.onTime = Boolean(ep.candidateTs && ep.candidateTs <= (ep.firstDecisionTs ?? ep.candidateTs));
    ep.late = Boolean(!ep.onTime && ep.candidateTs);
    ep.never = !ep.candidateTs;
    ep.stepsLate = ep.late ? Math.max(0, (ep.candidateStep ?? 0) - (ep.firstDecisionStep ?? 0)) : 0;
    ep.msToCandidate = ep.candidateTs ? Date.parse(ep.candidateTs) - Date.parse(ep.admittedTs ?? ep.firstDecisionTs) : null;
  }
  return { dir, mode: "shadow", events: events.length, episodes: [...episodes.values()] };
}

function analyzeActive(dir) {
  const lines = readLines(dir);
  const ledger = readJsonl(path.join(dir, "injection-ledger.jsonl")).filter((e) => e.kind === "injection_committed");
  const events = [];
  for (const line of lines) {
    let j; try { j = JSON.parse(line); } catch { continue; }
    if (["pre_step_decision", "need_admitted", "async_recall_ready", "recall_ready", "assistant_usage", "txn_persisted"].includes(j.kind)) events.push(j);
  }
  events.sort((a, b) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : 0));
  const episodes = new Map();
  const usage = new Map();
  const persisted = new Map();
  const decisions = [];
  for (const e of events) {
    if (e.kind === "assistant_usage") { const l = usage.get(e.sessionId) ?? []; l.push(e); usage.set(e.sessionId, l); continue; }
    if (e.kind === "txn_persisted") { persisted.set(e.txn, e.ts); continue; }
    if (e.kind === "need_admitted") {
      if (!episodes.has(e.id)) episodes.set(e.id, { needId: e.id, sessionId: e.sessionId, kind: e.needKind, gap: e.gap, blocking: e.blocking, stimulus: e.stimulus, admittedTs: e.ts, admittedTurn: e.turn, admittedStep: e.step });
      continue;
    }
    if (e.kind === "async_recall_ready" || e.kind === "recall_ready") {
      const id = e.needId ?? e.need; if (!id) continue;
      const ep = episodes.get(id); if (!ep) continue;
      ep.readyTs = ep.readyTs ? Math.min(ep.readyTs, e.ts) : e.ts;
      ep.readyFacts = e.facts ?? ep.readyFacts;
      ep.readyDurationMs = e.durationMs ?? ep.readyDurationMs;
      continue;
    }
    if (e.kind === "pre_step_decision") {
      const cand = new Map((e.candidates ?? []).map((c) => [c.need, c.candidateIds ?? []]));
      const injected = new Set((e.groups ?? []).flatMap((g) => (g.needs ?? (g.need ? [g.need] : []))));
      const groupNeed = new Map((e.groups ?? []).map((g) => [g.need ?? g.needs?.[0], g]));
      for (const n of e.needs ?? []) {
        let ep = episodes.get(n.id);
        if (!ep) {
          ep = { needId: n.id, sessionId: e.sessionId, kind: n.kind, gap: n.gap, blocking: n.blocking, stimulus: null, admittedTs: e.ts, admittedTurn: e.turn, admittedStep: e.step };
          episodes.set(n.id, ep);
        }
        ep.sessionId = ep.sessionId ?? e.sessionId;
        if (!ep.firstDecisionTs) { ep.firstDecisionTs = e.ts; ep.firstDecisionTurn = e.turn; ep.firstDecisionStep = e.step; }
        const ids = cand.get(n.id) ?? [];
        if (ids.length && !ep.candidateTs) { ep.candidateTs = e.ts; ep.candidateStep = e.step; ep.candidateCount = ids.length; }
        if (groupNeed.has(n.id) || injected.has(n.id)) {
          ep.decision = "inject";
          ep.injectDecisionTs = ep.injectDecisionTs ?? e.ts;
          ep.injectDecisionStep = ep.injectDecisionStep ?? e.step;
          ep.groupTokens = groupNeed.get(n.id)?.tokens ?? ep.groupTokens;
        } else if (!ep.decision && (e.abstained ?? []).some((a) => a.need === n.id)) {
          ep.decision = "abstain";
          ep.abstainReason = (e.abstained ?? []).find((a) => a.need === n.id)?.reason ?? null;
        }
      }
      decisions.push({
        ts: e.ts,
        sessionId: e.sessionId,
        turn: e.turn,
        step: e.step,
        needIds: [...new Set((e.groups ?? []).flatMap((g) => g.needs ?? (g.need ? [g.need] : [])))]
      });
    }
  }
  // One transaction can carry several groups. Current ledger rows list every
  // need in needIds; older rows recorded only the primary need, so attribute
  // that transaction to every need of the decision that produced it.
  for (const l of ledger) {
    const ids = new Set(Array.isArray(l.needIds) && l.needIds.length ? l.needIds : (l.needId ? [l.needId] : []));
    const decision = decisions.filter((d) =>
      d.sessionId === l.sessionId && d.ts <= l.ts &&
      (d.needIds.includes(l.needId) || d.needIds.some((id) => ids.has(id)))
    ).at(-1);
    if (decision) for (const id of decision.needIds) ids.add(id);
    for (const id of ids) {
      const ep = episodes.get(id);
      if (!ep) continue;
      ep.injectionTs = l.ts;
      ep.injectionSeq = l.seq;
      ep.injectionTokens = l.tokens;
      ep.injectionTxn = l.txnId;
      ep.injectionNeedIds = [...ids];
    }
  }
  for (const ep of episodes.values()) {
    ep.onTime = Boolean(ep.candidateTs && ep.candidateTs <= (ep.firstDecisionTs ?? ep.candidateTs));
    ep.late = Boolean(!ep.onTime && ep.candidateTs);
    ep.never = !ep.candidateTs;
    ep.msToCandidate = ep.candidateTs ? Date.parse(ep.candidateTs) - Date.parse(ep.admittedTs ?? ep.firstDecisionTs) : null;
    if (ep.injectionTs && ep.injectDecisionTs) {
      const list = usage.get(ep.sessionId) ?? [];
      const deadline = list.find((u) => u.ts > ep.injectDecisionTs);
      ep.injectionMs = Date.parse(ep.injectionTs) - Date.parse(ep.injectDecisionTs);
      ep.injectionDeadlineTs = deadline?.ts ?? null;
      ep.injectionOnTime = deadline ? ep.injectionTs <= deadline.ts : ep.injectionMs <= 5000;
    }
  }
  return { dir, mode: "active", events: events.length, ledger: ledger.length, episodes: [...episodes.values()] };
}

const shadow = analyzeShadow(shadowDir, since);
const actives = activeDirs.map(analyzeActive);

const summarize = (group) => summarizeEpisodes(group.episodes);

const groups = [shadow, ...actives];
const report = {
  schemaVersion: 1,
  kind: "runtime-delivery-v1",
  generatedAt: new Date().toISOString(),
  since,
  note: "Real DSH runtime audit logs. Candidate on-time = a candidate existed at the need's first pre-step decision; late = first appeared at a later step; never = no candidate before the need disappeared. Injection on-time = ledger persisted before the next assistant_usage of the same step.",
  shadow: { dir: shadow.dir, since, events: shadow.events, summary: summarize(shadow) },
  active: actives.map((a) => ({ dir: a.dir, events: a.events, ledger: a.ledger, summary: summarize(a) })),
  totals: summarize({ episodes: groups.flatMap((g) => g.episodes) })
};
fs.mkdirSync(path.dirname(outJson), { recursive: true });
fs.writeFileSync(outJson, JSON.stringify(report, null, 2) + "\n");
const lines = [
  "# Runtime delivery (E6)",
  "",
  "- Since: " + since,
  "- Shadow window: " + report.shadow.summary.admitted + " needs, candidate OTR " + report.shadow.summary.candidateOTR + " (on-time " + report.shadow.summary.onTime + ", late " + report.shadow.summary.late + ", never " + report.shadow.summary.never + ")",
  "- Active probe dirs: " + report.active.length,
  ...report.active.map((a) => "  - " + path.basename(a.dir) + ": " + a.summary.admitted + " needs, candidate OTR " + a.summary.candidateOTR + ", injection OTR " + a.summary.injectionOTR + " (" + a.summary.injectionOnTime + "/" + a.summary.injectionDecisions + "), injection p50/p95 " + a.summary.injectionLatencyMs.p50 + "/" + a.summary.injectionLatencyMs.p95 + "ms"),
  "",
  "Synthetic-free audit analysis; not a controlled A/B and not Task Success."
];
fs.writeFileSync(outMd, lines.join("\n") + "\n");
console.log(JSON.stringify({ shadow: report.shadow.summary, active: report.active.map((a) => ({ dir: path.basename(a.dir), summary: a.summary })), totals: report.totals }, null, 2));
