import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { normalizeConfig } from "../core/config/schema.mjs";
import { NeedDetector } from "../core/need/detector.mjs";
import { buildQuery } from "../core/need/query.mjs";
import { extractEntities, parseTopicsDocument } from "../core/facts/parser.mjs";
import { sha1 } from "../core/util/hash.mjs";
import { FactGraph } from "../core/graph/index.mjs";
import { select } from "../core/select/pipeline.mjs";
import { necessityGate } from "../core/select/necessity.mjs";
import { OpenVikingClient } from "../core/retrieval/client.mjs";
import { isWithinScope } from "../core/security/scope.mjs";
import { looksLikeFailure } from "../core/util/text.mjs";
import { estimateText } from "../core/tokens/estimate.mjs";
import { parseSessionFile, stimuliFromEvents } from "./lib/session-log.mjs";
import { extractTaskFrame, isCheckpointMessage, isDelegatedMessage, toolQuestion } from "../core/need/task-frame.mjs";
import { conflictsWithInjected, isInvestigativeTask, novelEntities } from "../core/need/signals.mjs";
import { updateDecisionFrame, summarizeDecisionFrame } from "../core/need/decision-frame.mjs";
import { factsFromDocuments, mergeRanked } from "../core/retrieval/rank.mjs";

const root = resolve(import.meta.dirname, "..");
const sessions = JSON.parse(process.env.AUDIT_SESSIONS_JSON ?? "null") ?? [
  { id: "21e6abe9-8e49-401c-aaf5-4cc69762e10d", label: "F064" },
  { id: "779f8969-fa59-476e-be0f-a23f412fe4c8", label: "R13" }
];
const project = "openviking";
function credential() {
  if (process.env.OPENVIKING_API_KEY) return process.env.OPENVIKING_API_KEY;
  try { return JSON.parse(readFileSync(join(homedir(), ".openviking", "ovcli.conf"), "utf8")).api_key || ""; } catch { return ""; }
}
const config = normalizeConfig({
  mode: "active", scope: { project }, retrieval: { route: "find", maxTopics: 5 },
  openviking: { apiKey: credential(), timeoutMs: 15000 }, audit: { dir: "state/case-audit" },
  select: { grounding: true }
});
config.scope.scopeUri = "viking://user/admin/memories/topics/" + project + "/";
const client = new OpenVikingClient(config, { redactor: null });

function isIdentifierLike(entity) {
  const s = String(entity ?? "");
  if (s.length < 2) return false;
  return /[0-9]/.test(s) || /[\/._-]/.test(s) || /[A-Z].*[A-Z]/.test(s) || /[\u4e00-\u9fff]/.test(s);
}
function makeState() {
  let seq = 0;
  return {
    needs: new Map(), facts: new Map(), injections: new Map(), shadowInjections: new Map(), entities: new Set(),
    taskFrame: null, taskSummary: "", decisionFrame: null, observations: [], lastObservation: null,
    provisionalMeta: new Map(), turnNewNeeds: 0, step: 1, turn: 1, epoch: 0,
    nextId(prefix) { return prefix + "-a" + (++seq); }
  };
}
function knownSummary(state) {
  return {
    entities: [...state.entities].slice(-12),
    injections: state.injections.size,
    factsInWorkingSet: state.facts.size,
    needs: [...state.needs.values()].filter((n) => n.status === "open").map((n) => ({ id: n.id, gap: n.gap.type, focus: n.structure?.focus })),
    task: state.taskSummary.slice(0, 180)
  };
}
function intentOf(stimulus) {
  let a = {};
  try { a = JSON.parse(stimulus.args || "{}"); } catch { a = {}; }
  return ["description", "query", "intent", "reason", "purpose"]
    .map((k) => a?.[k]).find((v) => typeof v === "string" && v.trim())?.trim().slice(0, 300) ?? "";
}
function frameFor(state) {
  return summarizeDecisionFrame(state.decisionFrame ?? {});
}
const admitted = [];
for (const entry of sessions) {
  const file = join(homedir(), ".dsh", "sessions", "--D-OpenVikingData--", entry.id, "session.v4.jsonl.zstd");
  const parsed = parseSessionFile(file);
  const stimuli = stimuliFromEvents(parsed.events);
  const state = makeState();
  const detector = new NeedDetector({ config });
  for (const stimulus of stimuli) {
    state.step = stimulus.step ?? state.step;
    state.turn = stimulus.turn ?? state.turn;
    if (stimulus.type === "user-message") {
      if (isCheckpointMessage(stimulus.text) || isDelegatedMessage(stimulus.text)) continue;
      const frame = extractTaskFrame(stimulus.text);
      state.taskFrame = frame;
      state.taskSummary = frame.question;
      for (const e of extractEntities(frame.question)) state.entities.add(e);
      updateDecisionFrame({ state, stimulus, openNeeds: [...state.needs.values()].filter((n) => n.status === "open"), knownFacts: [] });
      const entities = extractEntities(frame.question);
      const list = detector.detectAndAdmit({ type: "user-message", text: frame.question, entities, question: frame.question, taskFrame: frame, messageClass: "human" }, state);
      for (const need of list) admitted.push({ session: entry.id, step: state.step, turn: state.turn, source: "user-message", tool: null, intent: frame.question.slice(0, 220), known: knownSummary(state), frame: frameFor(state), need });
    } else if (stimulus.type === "tool-start") {
      const intent = intentOf(stimulus);
      updateDecisionFrame({ state, stimulus, openNeeds: [...state.needs.values()].filter((n) => n.status === "open"), knownFacts: [] });
      const newEntities = intent
        ? novelEntities({ text: intent, known: new Set(state.entities), max: 3 })
          .filter((e) => isIdentifierLike(e))
          .filter((e) => !/\.(mjs|js|cjs|ts|py|json|jsonl|md|txt|ya?ml|ps1|sh|log|csv|html)$/i.test(e))
          .slice(0, 1)
        : [];
      for (const e of newEntities) state.entities.add(e);
      if (!newEntities.length) continue;
      const question = toolQuestion({ taskSummary: state.taskFrame?.question ?? state.taskSummary, tool: stimulus.tool, args: intent, outcome: "start" });
      const list = detector.detectAndAdmit({ type: "tool-start", text: (stimulus.tool + " " + stimulus.args).slice(0, 800), tool: stimulus.tool, entities: newEntities, newEntities, question }, state);
      for (const need of list) admitted.push({ session: entry.id, step: state.step, turn: state.turn, source: "tool-start", tool: stimulus.tool, intent, known: knownSummary(state), frame: frameFor(state), need });
    } else if (stimulus.type === "tool-result") {
      const failed = stimulus.isError || looksLikeFailure(stimulus.text);
      updateDecisionFrame({ state, stimulus: { ...stimulus, isError: failed }, openNeeds: [...state.needs.values()].filter((n) => n.status === "open"), knownFacts: [] });
      const known = new Set(state.entities);
      const newEntities = novelEntities({ text: stimulus.text.slice(0, 1200), known, max: 2 }).filter((e) => isIdentifierLike(e));
      const investigative = isInvestigativeTask(state.taskFrame?.question ?? state.taskSummary);
      const delegatedTask = Boolean(state.taskFrame?.delegated) || isDelegatedMessage(state.taskFrame?.question ?? "");
      const successNovelty = !failed && !stimulus.repeated && investigative && !delegatedTask && newEntities.length > 0;
      const visible = [...state.injections.values()];
      const conflicts = conflictsWithInjected({ text: stimulus.text, entities: [...known], injections: visible });
      const errorEntities = extractEntities(stimulus.text.slice(0, 800)).filter((e) => isIdentifierLike(e));
      const focusEntities = failed ? (errorEntities.length ? errorEntities : [...known]) : (newEntities.length ? newEntities : errorEntities);
      for (const e of newEntities) state.entities.add(e);
      const question = toolQuestion({ taskSummary: state.taskFrame?.question ?? state.taskSummary, tool: stimulus.tool, args: "", detail: stimulus.text.slice(0, 200), outcome: failed ? "error" : "success" });
      const list = detector.detectAndAdmit({
        type: "tool-result", text: stimulus.text, tool: stimulus.tool, isError: failed,
        empty: stimulus.empty, repeated: stimulus.repeated, entities: [...new Set(focusEntities)], newEntities,
        conflictsWithInjected: conflicts.length ? conflicts : null, successNovelty, investigative, question
      }, state);
      for (const need of list) admitted.push({ session: entry.id, step: state.step, turn: state.turn, source: "tool-result", tool: stimulus.tool, intent: stimulus.text.slice(0, 220), known: knownSummary(state), frame: frameFor(state), need });
    }
  }
}

const targets = [];
for (const item of admitted) {
  const isF064 = item.session.startsWith("21e6abe9") && item.need.ruleId === "R5" && /operational guidance/i.test(item.intent ?? "");
  const isR13 = item.need.ruleId === "R13" && (item.session.startsWith("779f8969") || item.session.startsWith("21e6abe9"));
  if (!isF064 && !isR13) continue;
  targets.push({ ...item, kind: isF064 ? "F064" : "R13" });
}

const results = [];
for (const target of targets) {
  const need = target.need;
  let payload = null, error = null;
  try {
    const query = buildQuery(need, { decisionFrame: target.frame });
    payload = await client.find(query, { targetUri: config.scope.scopeUri, limit: 5, readContent: true, timeoutMs: 15000 });
    const raw = payload?.result?.memories ?? payload?.result?.items ?? [];
    const items = (Array.isArray(raw) ? raw : []).filter((it) => isWithinScope(String(it?.uri ?? ""), config.scope.scopeUri));
    const docs = items.map((it) => {
      const text = String(it?.content ?? it?.abstract ?? "");
      return { ...it, parsed: parseTopicsDocument(text, { uri: String(it.uri), docRevision: sha1(text), scopeUri: config.scope.scopeUri }) };
    });
    const all = factsFromDocuments(docs, { need, decisionFrame: target.frame, config });
    const graph = new FactGraph();
    for (const fact of all) graph.addFact(fact);
    const gate = all.length ? necessityGate({ need, facts: all, config }) : { ok: false, reason: "no_candidates", rejected: [] };
    let selection = { decision: "abstain", groups: [] };
    let selection64 = { decision: "abstain", groups: [] };
    const pool64 = mergeRanked([], all, { max: 64, need, decisionFrame: target.frame, config });
    try {
      selection = select({ needs: [need], candidatesFor: () => all, graph,
        runtimeFacts: { platform: process.platform, scopeUri: config.scope.scopeUri, knownFactIds: new Set(), decisionFrame: target.frame }, config });
      const graph64 = new FactGraph();
      for (const fact of pool64) graph64.addFact(fact);
      selection64 = select({ needs: [need], candidatesFor: () => pool64, graph: graph64,
        runtimeFacts: { platform: process.platform, scopeUri: config.scope.scopeUri, knownFactIds: new Set(), decisionFrame: target.frame }, config });
    } catch (e) { error = String(e?.message ?? e); }
    const chosen = selection.groups.flatMap((g) => g.facts);
    const factIds = new Set(chosen.map((f) => f.id));
    const f064 = all.find((f) => f.nativeId === "F064" && /本机是 OpenViking/.test(f.statement));
    results.push({
      kind: target.kind, session: target.session, step: target.step, rule: need.ruleId, gap: need.gap.type,
      focus: need.structure?.focus ?? null, question: String(need.question).slice(0, 500),
      toolIntent: target.intent, knownAtDecision: target.known, frameAtDecision: target.frame,
      query, topics: docs.length, parsedFacts: docs.reduce((n, d) => n + (d.parsed?.facts?.length ?? 0), 0), candidates: all.length,
      gate: gate.ok ? "ok" : gate.reason,
      gateReasons: [...new Set((gate.rejected ?? []).map((r) => r.reason))].slice(0, 8),
      decision: selection.decision,
      decisionAt64: selection64.decision,
      selectedAt64: selection64.groups.flatMap((g) => g.facts).map((f) => f.nativeId),
      selected: chosen.map((f) => ({ nativeId: f.nativeId, statement: String(f.statement).slice(0, 180), tokens: estimateText(f.statement) })),
      targetNativeF064: f064 ? { present: true, selected: factIds.has(f064.id), rank: all.indexOf(f064) + 1, rankAt64: pool64.indexOf(f064) + 1 || null } : { present: false },
      counterexampleFacts: all.filter((f) => (f.answersGap ?? []).includes("counterexample")).length,
      topRanked: all.slice(0, 8).map((f) => ({ nativeId: f.nativeId, gap: f.answersGap, statement: String(f.statement).slice(0, 140) })),
      error
    });
  } catch (e) {
    error = String(e?.message ?? e);
    results.push({ kind: target.kind, session: target.session, step: target.step, rule: need.ruleId, gap: need.gap.type, focus: need.structure?.focus ?? null, question: String(need.question).slice(0, 500), toolIntent: target.intent, knownAtDecision: target.known, frameAtDecision: target.frame, error });
  }
}

mkdirSync(join(root, "eval", "results"), { recursive: true });
const out = { generatedAt: new Date().toISOString(), scope: "current-code reconstruction; counterfactual, not live injection", sourceSessions: sessions, targets: results };
const outPath = join(root, "eval", "results", "case-audit.json");
writeFileSync(outPath, JSON.stringify(out, null, 2));
console.log(JSON.stringify({ outPath, targets: results.length, summary: results.map((r) => ({ kind: r.kind, session: r.session.slice(0, 8), step: r.step, gap: r.gap, focus: r.focus, gate: r.gate, decision: r.decision, decisionAt64: r.decisionAt64, candidates: r.candidates, selectedAt64: r.selectedAt64, selected: r.selected?.length ?? 0, f064: r.targetNativeF064, error: r.error })) }, null, 1));
