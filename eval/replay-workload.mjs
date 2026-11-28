import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { normalizeConfig } from "../core/config/schema.mjs";
import { NeedDetector } from "../core/need/detector.mjs";
import { buildQuery } from "../core/need/query.mjs";
import { extractEntities, parseTopicsDocument } from "../core/facts/parser.mjs";
import { FactGraph } from "../core/graph/index.mjs";
import { select } from "../core/select/pipeline.mjs";
import { necessityGate } from "../core/select/necessity.mjs";
import { OpenVikingClient } from "../core/retrieval/client.mjs";
import { isWithinScope } from "../core/security/scope.mjs";
import { looksLikeFailure } from "../core/util/text.mjs";
import { estimateText } from "../core/tokens/estimate.mjs";
import { sha1 } from "../core/util/hash.mjs";
import { parseSessionFile, pickSessions, stimuliFromEvents } from "./lib/session-log.mjs";
import { extractTaskFrame, isCheckpointMessage, isDelegatedMessage, toolQuestion } from "../core/need/task-frame.mjs";
import { conflictsWithInjected, isInvestigativeTask, novelEntities } from "../core/need/signals.mjs";
import { updateDecisionFrame } from "../core/need/decision-frame.mjs";
import { mergeRanked } from "../core/retrieval/rank.mjs";
import { probeProvisional } from "../core/need/provisional.mjs";
function isIdentifierLike(entity) {
  const s = String(entity ?? "");
  if (s.length < 2) return false;
  return /[0-9]/.test(s) || /[\/._-]/.test(s) || /[A-Z].*[A-Z]/.test(s) || /[\u4e00-\u9fff]/.test(s);
}

const root = resolve(import.meta.dirname, "..");
const sessionsRoot = process.env.EVAL_SESSIONS_ROOT ?? join(homedir(), ".dsh", "sessions");
const perWorkspace = Number(process.env.EVAL_PER_WORKSPACE ?? 4);
const maxSessions = Number(process.env.EVAL_MAX_SESSIONS ?? 28);
const maxNeedsPerSession = Number(process.env.EVAL_MAX_NEEDS_PER_SESSION ?? 6);
const maxRetrievals = Number(process.env.EVAL_MAX_RETRIEVALS ?? 160);
const maxTopics = Number(process.env.EVAL_MAX_TOPICS ?? 5);
const resultName = process.env.EVAL_RESULT_NAME ?? "workload-replay";
const armName = String(process.env.EVAL_ARM ?? "F").toUpperCase();
const ARM_CONFIG = {
  A: { decision: false, rank: false, provisional: false, tier2: false },
  B: { decision: false, rank: true, provisional: false, tier2: false },
  C: { decision: true, rank: false, provisional: false, tier2: false },
  D: { decision: true, rank: false, provisional: true, tier2: false },
  F: { decision: true, rank: true, provisional: true, tier2: false },
  "F-NO-FRAME": { decision: false, rank: true, provisional: true, tier2: false },
  "F-NO-RANK": { decision: true, rank: false, provisional: true, tier2: false },
  "F-NO-PROVISIONAL": { decision: true, rank: true, provisional: false, tier2: false }
};
const arm = ARM_CONFIG[armName] ?? ARM_CONFIG.F;

const PROJECT_MAP = [
  [/sparklink-eval/i, "sparklink-eval"],
  [/sparklink/i, "sparklink-dev"],
  [/6tisch/i, "6tisch-parallel-join"],
  [/document-trade|a-share|trade/i, null],
  [/openviking|dsh-memory-reflex|deepseek-harness/i, "openviking"]
];
function projectFor(workspace) {
  for (const [re, project] of PROJECT_MAP) if (re.test(workspace)) return project;
  return null;
}

function credential() {
  if (process.env.OPENVIKING_API_KEY) return process.env.OPENVIKING_API_KEY;
  try { return JSON.parse(readFileSync(join(homedir(), ".openviking", "ovcli.conf"), "utf8")).api_key || ""; } catch { return ""; }
}

const configs = new Map();
function configFor(project) {
  if (configs.has(project)) return configs.get(project);
  const config = normalizeConfig({
    mode: "active",
    scope: { project },
    retrieval: { route: "find", maxTopics },
    openviking: { apiKey: credential(), timeoutMs: 15000 },
    audit: { dir: "state/eval-audit" }
  });
  config.scope.scopeUri = "viking://user/admin/memories/topics/" + project + "/";
  config.decision.enabled = arm.decision;
  config.retrieval.factRanking = arm.rank;
  config.provisional.enabled = arm.provisional;
  // No model is used in this replay; tier2 stays off even in an E arm.
  config.tier2.enabled = false;
  configs.set(project, config);
  return config;
}

function percentile(values, p) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p))];
}

function makeState() {
  let seq = 0;
  return {
    needs: new Map(), facts: new Map(), injections: new Map(), entities: new Set(),
    taskFrame: null, taskSummary: "", turnNewNeeds: 0, step: 1, turn: 0, epoch: 0,
    decisionFrame: null, observations: [], lastObservation: null, provisionalMeta: new Map(), provisionalThisTurn: 0,
    nextId(prefix) { return prefix + "-r" + (++seq); }
  };
}

const clients = new Map();
function clientFor(project) {
  if (!clients.has(project)) clients.set(project, new OpenVikingClient(configFor(project), { redactor: null }));
  return clients.get(project);
}

const retrievalCache = new Map();
async function retrieve(project, scope, need, decisionFrame = null) {
  const query = buildQuery(need, { decisionFrame });
  const key = scope + "|" + query;
  if (retrievalCache.has(key)) return retrievalCache.get(key);
  const started = Date.now();
  let payload = null;
  let error = null;
  try {
    payload = await clientFor(project).find(query, { targetUri: scope, limit: maxTopics, readContent: true, timeoutMs: 15000 });
  } catch (e) { error = String(e?.message ?? e); }
  const durationMs = Date.now() - started;
  const raw = payload?.result?.memories ?? payload?.result?.items ?? payload?.data?.item ?? [];
  const items = (Array.isArray(raw) ? raw : []).filter((it) => isWithinScope(String(it?.uri ?? ""), scope));
  const candidates = [];
  const seen = new Set();
  for (const item of items) {
    const text = String(item?.content ?? item?.abstract ?? "");
    const doc = parseTopicsDocument(text, { uri: String(item.uri), docRevision: sha1(text), scopeUri: scope });
    for (const fact of doc.facts ?? []) {
      if (seen.has(fact.id)) continue;
      seen.add(fact.id);
      candidates.push(fact);
    }
  }
  const out = { query, candidates, durationMs, topics: items.length, error };
  retrievalCache.set(key, out);
  return out;
}

const idsFile = process.env.EVAL_SESSION_IDS_FILE ?? null;
const only = idsFile ? new Set(readFileSync(idsFile, "utf8").split(/\s+/).filter(Boolean)) : null;
const picked = pickSessions(sessionsRoot, { perWorkspace, only }).slice(0, maxSessions);
const sessions = [];
const silentAll = [];
function messageClass(text) {
  const s = String(text ?? "");
  if (/^\[dsh-/.test(s) || /你是 .*subagent/i.test(s) || /delegated review/i.test(s)) return "delegated";
  return s.length > 800 ? "long_human" : "human";
}
const totals = {
  sessions: 0, events: 0, userMessages: 0, toolStarts: 0, toolResults: 0, toolErrors: 0, toolFailures: 0,
  admitted: 0, rejected: 0, retrievals: 0, retrievalErrors: 0,
  humanMessages: 0, delegatedMessages: 0, longHumanMessages: 0,
  decisions: { inject: 0, abstain: 0 }, injectedTokens: 0
};
const gateReasons = {};
const rejectionReasons = {};
const byRule = {};
const byStimulus = {};
const byProject = {};
const samples = [];
const latencies = [];
let retrievals = 0;

for (const entry of picked) {
  const project = projectFor(entry.workspace);
  let parsed;
  try { parsed = parseSessionFile(entry.file); } catch (e) {
    sessions.push({ session: entry.session, workspace: entry.workspace, project, error: String(e.message) });
    continue;
  }
  const stimuli = stimuliFromEvents(parsed.events);
  const config = project ? configFor(project) : null;
  const detector = config ? new NeedDetector({ config }) : null;
  const state = makeState();
  const view = { needs: state.needs, facts: state.facts, candidates: new Map() };
  const maybeProvisional = () => {
    if (!config?.provisional?.enabled) return null;
    try {
      const p = probeProvisional({ state, frame: state.decisionFrame, view, config, detector });
      if (p?.need) admitted.push({ need: p.need, step: state.step, turn: state.turn });
      return p;
    } catch { return null; }
  };
  const refresh = (stimulus) => {
    if (!config) return null;
    state.step = stimulus.step ?? state.step;
    if (state.turn !== stimulus.turn) { state.turn = stimulus.turn; state.provisionalThisTurn = 0; state.turnNewNeeds = 0; }
    if (!config.decision.enabled) { state.decisionFrame = null; return null; }
    return updateDecisionFrame({ state, stimulus, openNeeds: state.needs.values(), knownFacts: [], epoch: state.epoch });
  };
  const admitted = [];
  const silent = [];
  const counts = { userMessages: 0, toolStarts: 0, toolResults: 0, toolErrors: 0, toolFailures: 0, humanMessages: 0, delegatedMessages: 0, longHumanMessages: 0 };
  for (const stimulus of stimuli) {
    state.step = stimulus.step ?? state.step;
    if (stimulus.type === "user-message") {
      counts.userMessages++;
      const cls = messageClass(stimulus.text);
      if (cls === "delegated") counts.delegatedMessages++;
      else if (cls === "long_human") counts.longHumanMessages++;
      else counts.humanMessages++;
      if (!detector) continue;
      const frame = extractTaskFrame(stimulus.text);
      state.taskFrame = frame;
      refresh(stimulus);
      state.taskSummary = frame.question;
      const entities = extractEntities(frame.question);
      for (const e of entities) state.entities.add(e);
      if (isCheckpointMessage(stimulus.text) || isDelegatedMessage(stimulus.text)) {
        counts.checkpointsSuppressed++;
        silent.push({ type: "user-message", text: frame.question.slice(0, 600), suppressed: "delegated_checkpoint", project, session: entry.session });
        continue;
      }
      const list = detector.detectAndAdmit({
        type: "user-message", text: frame.question, entities, question: frame.question, taskFrame: frame, messageClass: cls
      }, state);
      for (const n of list) { n.__messageClass = cls; admitted.push({ need: n, step: stimulus.step, turn: stimulus.turn }); }
      refresh(stimulus);
      maybeProvisional();
      if (!list.length) silent.push({ type: "user-message", text: frame.question.slice(0, 600), project, session: entry.session, admitted: 0 });
    } else if (stimulus.type === "tool-start") {
      counts.toolStarts++;
      if (!detector) continue;
      let parsedArgs = {};
      try { parsedArgs = JSON.parse(stimulus.args || "{}"); } catch { parsedArgs = {}; }
      const intent = ["description", "query", "intent", "reason", "purpose"]
        .map((k) => parsedArgs?.[k]).find((v) => typeof v === "string" && v.trim())?.trim().slice(0, 300) ?? "";
      if (!intent) { silent.push({ type: "tool-start", tool: stimulus.tool, text: "", project, session: entry.session, admitted: 0, reason: "no_intent" }); continue; }
      const newEntities = novelEntities({ text: intent, known: new Set(state.entities), max: 3 })
        .filter((e) => isIdentifierLike(e))
        .filter((e) => !/\.(mjs|js|cjs|ts|py|json|jsonl|md|txt|ya?ml|ps1|sh|log|csv|html)$/i.test(e))
        .slice(0, 1);
      if (!newEntities.length) { silent.push({ type: "tool-start", tool: stimulus.tool, text: intent.slice(0, 300), project, session: entry.session, admitted: 0, reason: "no_new_entity" }); continue; }
      const list = detector.detectAndAdmit({
        type: "tool-start", text: `${stimulus.tool} ${stimulus.args}`.slice(0, 800), tool: stimulus.tool,
        entities: newEntities, newEntities,
        question: toolQuestion({ taskSummary: state.taskFrame?.question ?? state.taskSummary, tool: stimulus.tool, args: intent, outcome: "start" })
      }, state);
      for (const n of list) admitted.push({ need: n, step: stimulus.step, turn: stimulus.turn });
      refresh(stimulus);
      maybeProvisional();
      if (!list.length) silent.push({ type: "tool-start", tool: stimulus.tool, text: intent.slice(0, 300), project, session: entry.session, admitted: 0, reason: "not_admitted" });
    } else {
      counts.toolResults++;
      if (stimulus.isError) counts.toolErrors++;
      const failed = stimulus.isError || looksLikeFailure(stimulus.text);
      if (failed) counts.toolFailures++;
      if (!detector) continue;
      const text = stimulus.text;
      const known = new Set(state.entities);
      const newEntities = novelEntities({ text: text.slice(0, 1200), known, max: 2 })
        .filter((e) => isIdentifierLike(e));
      const investigative = isInvestigativeTask(state.taskFrame?.question ?? state.taskSummary);
      const delegatedTask = Boolean(state.taskFrame?.delegated) || isDelegatedMessage(state.taskFrame?.question ?? "");
      const successNovelty = !failed && !stimulus.repeated && investigative && !delegatedTask && newEntities.length > 0;
      const visible = [...state.injections.values()];
      const conflicts = conflictsWithInjected({ text, entities: [...known], injections: visible });
      const errorEntities = extractEntities(text.slice(0, 800)).filter((e) => isIdentifierLike(e));
      const focusEntities = failed
        ? (errorEntities.length ? errorEntities : [...known])
        : (newEntities.length ? newEntities : errorEntities);
      const list = detector.detectAndAdmit({
        type: "tool-result", text, tool: stimulus.tool,
        isError: failed, empty: stimulus.empty, repeated: stimulus.repeated,
        entities: [...new Set(focusEntities)], newEntities, conflictsWithInjected: conflicts.length ? conflicts : null,
        successNovelty, investigative,
        question: toolQuestion({ taskSummary: state.taskFrame?.question ?? state.taskSummary, tool: stimulus.tool, args: "", detail: text.slice(0, 200), outcome: failed ? "error" : "success" })
      }, state);
      for (const n of list) admitted.push({ need: n, step: stimulus.step, turn: stimulus.turn });
      refresh(stimulus);
      maybeProvisional();
      if (!list.length) silent.push({ type: "tool-result", tool: stimulus.tool, text: text.slice(0, 500), failed, project, session: entry.session, admitted: 0, reason: "not_admitted" });
    }
  }
  const selected = admitted.slice(0, maxNeedsPerSession);
  silentAll.push(...silent);
  const needResults = [];
  for (const { need } of selected) {
    if (!project || retrievals >= maxRetrievals) break;
    const scope = config.scope.scopeUri;
    retrievals++;
    let result;
    try { result = await retrieve(project, scope, need, state.decisionFrame); } catch (e) { result = { error: String(e.message ?? e), candidates: [], durationMs: 0, topics: 0 }; }
    if (result.error) totals.retrievalErrors++;
    if (result.durationMs) latencies.push(result.durationMs);
    const candidatesAll = result.candidates;
    for (const f of candidatesAll) state.facts.set(f.id, f);
    const candidates = mergeRanked([], candidatesAll, { max: config.limits.maxCandidates, need, decisionFrame: state.decisionFrame, config });
    const graph = new FactGraph();
    for (const fact of candidates) graph.addFact(fact);
    const gate = candidates.length ? necessityGate({ need, facts: candidates, config }) : { ok: false, reason: "no_candidates" };
    let selection = { decision: "abstain", groups: [] };
    try {
      selection = select({
        needs: [need], candidatesFor: () => candidates, graph,
        runtimeFacts: { platform: process.platform, scopeUri: scope, knownFactIds: new Set(), decisionFrame: state.decisionFrame }, config
      });
    } catch { /* keep abstain */ }
    const chosen = selection.groups.flatMap((g) => g.facts);
    const tokens = chosen.reduce((n, f) => n + estimateText(f.statement), 0);
    totals.decisions[selection.decision]++;
    totals.injectedTokens += tokens;
    if (!gate.ok) {
      gateReasons[gate.reason] = (gateReasons[gate.reason] || 0) + 1;
      const seenReasons = new Set();
      for (const r of gate.rejected ?? []) {
        const key = String(r.reason ?? "unknown");
        if (seenReasons.has(key)) continue;
        seenReasons.add(key);
        rejectionReasons[key] = (rejectionReasons[key] || 0) + 1;
      }
    }
    needResults.push({
      need: need.id, rule: need.ruleId, stimulus: need.source.type, kind: need.kind, gap: need.gap.type,
      question: String(need.question).slice(0, 160), messageClass: need.__messageClass ?? null, candidates: candidates.length, candidatesAll: candidatesAll.length,
      gate: gate.ok ? "ok" : gate.reason, decision: selection.decision, facts: chosen.length, tokens
    });
    if (samples.length < 24) {
      samples.push({
        session: entry.session, project, messageClass: need.__messageClass ?? null, question: String(need.question).slice(0, 140),
        rule: need.ruleId, candidates: candidates.length, gate: gate.ok ? "ok" : gate.reason,
        decision: selection.decision,
        facts: chosen.slice(0, 3).map((f) => ({ id: f.nativeId ?? f.id, statement: String(f.statement).slice(0, 130) }))
      });
    }
  }
  totals.sessions++;
  totals.events += parsed.events.length;
  totals.userMessages += counts.userMessages;
  totals.toolStarts += counts.toolStarts;
  totals.silentSteps = (totals.silentSteps ?? 0) + silent.length;
  totals.toolResults += counts.toolResults;
  totals.toolErrors += counts.toolErrors;
  totals.toolFailures += counts.toolFailures;
  totals.humanMessages += counts.humanMessages;
  totals.delegatedMessages += counts.delegatedMessages;
  totals.longHumanMessages += counts.longHumanMessages;
  totals.admitted += admitted.length;
  totals.retrievals += needResults.length;
  if (admitted.length) byProject[project ?? "unmapped"] = (byProject[project ?? "unmapped"] || 0) + admitted.length;
  for (const { need } of admitted) {
    byRule[need.ruleId] = (byRule[need.ruleId] || 0) + 1;
    byStimulus[need.source.type] = (byStimulus[need.source.type] || 0) + 1;
  }
  sessions.push({
    session: entry.session, workspace: entry.workspace, project, bytes: entry.bytes, frames: parsed.frames,
    events: parsed.events.length, userMessages: counts.userMessages, toolStarts: counts.toolStarts, humanMessages: counts.humanMessages, delegatedMessages: counts.delegatedMessages, longHumanMessages: counts.longHumanMessages, toolResults: counts.toolResults,
    toolErrors: counts.toolErrors, toolFailures: counts.toolFailures, admitted: admitted.length,
    evaluated: needResults.length, results: needResults
  });
}

const silentSamples = silentAll.slice(0, 200);
const report = {
  generatedAt: new Date().toISOString(),
  kind: "current-memory-counterfactual",
  source: sessionsRoot,
  scope: "descriptive replay of historical session stimuli; no model, no injection, no labels",
  params: { perWorkspace, maxSessions, maxNeedsPerSession, maxRetrievals, maxTopics, arm: armName, toggles: arm, sessionIdsFile: idsFile ? idsFile.replace(/\\/g, "/").split("/").pop() : null },
  totals: {
    ...totals,
    injectionRate: totals.retrievals ? Number((totals.decisions.inject / totals.retrievals).toFixed(4)) : null,
    toolFailureRate: totals.toolResults ? Number((totals.toolFailures / totals.toolResults).toFixed(4)) : null
  },
  byProject, byRule, byStimulus, gateReasons, rejectionReasons,
  latency: { p50: percentile(latencies, 0.5), p95: percentile(latencies, 0.95), n: latencies.length },
  sessions, samples, silentSamples
};
mkdirSync(join(root, "eval", "results"), { recursive: true });
const jsonPath = join(root, "eval", "results", resultName + ".json");
writeFileSync(jsonPath, JSON.stringify(report, null, 2), "utf8");

const lines = [
  "# Real workload replay",
  "",
  "Arm: " + armName + " (decision=" + arm.decision + ", rank=" + arm.rank + ", provisional=" + arm.provisional + ")  \n",
  "Generated: " + report.generatedAt,
  "Sessions: " + report.totals.sessions + " · user messages: " + report.totals.userMessages + " (human " + report.totals.humanMessages + ", long human " + report.totals.longHumanMessages + ", delegated " + report.totals.delegatedMessages + ") · tool results: " + report.totals.toolResults + " · tool failures: " + report.totals.toolFailures,
  "Admitted needs: " + report.totals.admitted + " · evaluated (bounded): " + report.totals.retrievals + " · injection: " + report.totals.decisions.inject + " · abstain: " + report.totals.decisions.abstain + " · tokens: " + report.totals.injectedTokens,
  "Retrieval p50/p95: " + report.latency.p50 + "/" + report.latency.p95 + " ms · errors: " + report.totals.retrievalErrors,
  "", "## By project", "",
  ...Object.entries(byProject).map(([k, v]) => "- " + k + ": " + v + " admitted"),
  "", "## By rule", "",
  ...Object.entries(byRule).map(([k, v]) => "- " + k + ": " + v),
  "", "## Gate reasons", "",
  ...Object.entries(gateReasons).map(([k, v]) => "- " + k + ": " + v),
  "", "## Coverage rejections (per need)", "",
  ...Object.entries(rejectionReasons).map(([k, v]) => "- " + k + ": " + v),
  "", "## Samples", ""
];
for (const s of samples) {
  lines.push("- [" + s.decision + "] " + s.project + " · " + s.rule + " · " + (s.messageClass ?? "tool") + " · candidates " + s.candidates + " · gate " + s.gate);
  lines.push("  Q: " + s.question);
  for (const f of s.facts) lines.push("  " + f.id + ": " + f.statement);
}
const mdPath = join(root, "eval", "results", resultName + ".md");
writeFileSync(mdPath, lines.join("\n"), "utf8");
console.log(JSON.stringify({ jsonPath, mdPath, totals: report.totals, byProject, gateReasons, rejectionReasons, latency: report.latency, byRule }, null, 1));
