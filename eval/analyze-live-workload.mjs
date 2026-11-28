import { mkdirSync, readFileSync, writeFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";
import { normalizeConfig } from "../core/config/schema.mjs";
import { NeedDetector } from "../core/need/detector.mjs";
import { buildQuery } from "../core/need/query.mjs";
import { extractEntities, parseTopicsDocument } from "../core/facts/parser.mjs";
import { FactGraph } from "../core/graph/index.mjs";
import { select } from "../core/select/pipeline.mjs";
import { OpenVikingClient } from "../core/retrieval/client.mjs";
import { isWithinScope } from "../core/security/scope.mjs";
import { estimateText } from "../core/tokens/estimate.mjs";
import { sha1 } from "../core/util/hash.mjs";
import { looksLikeFailure } from "../core/util/text.mjs";
import { parseSessionFile, pickSessions } from "./lib/session-log.mjs";

const root = resolve(import.meta.dirname, "..");
const sessionsRoot = process.env.EVAL_SESSIONS_ROOT ?? join(homedir(), ".dsh", "sessions");
const perWorkspace = Number(process.env.EVAL_PER_WORKSPACE ?? 0);
const maxSessions = Number(process.env.EVAL_MAX_SESSIONS ?? 0);
const resultName = process.env.EVAL_RESULT_NAME ?? "live-workload-needs";
const retrieve = process.env.EVAL_RETRIEVE === "1";
const maxRetrievals = Number(process.env.EVAL_MAX_RETRIEVALS ?? 200);
const maxTopics = Number(process.env.EVAL_MAX_TOPICS ?? 5);
const vikingRoot = process.env.OPENVIKING_DATA_ROOT ?? "D:/OpenVikingData/viking";
const callNames = new Map();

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
    mode: "shadow",
    scope: { project },
    retrieval: { route: "find", maxTopics },
    openviking: { apiKey: credential(), timeoutMs: 15000 },
    audit: { dir: "state/eval-audit" }
  });
  config.scope.scopeUri = "viking://user/admin/memories/topics/" + project + "/";
  configs.set(project, config);
  return config;
}
const clients = new Map();
function clientFor(project) {
  if (!clients.has(project)) clients.set(project, new OpenVikingClient(configFor(project), { redactor: null }));
  return clients.get(project);
}
function messageClass(text) {
  const s = String(text ?? "");
  if (/^\[dsh-/.test(s) || /你是 .*subagent/i.test(s) || /delegated review/i.test(s)) return "delegated";
  return s.length > 800 ? "long_human" : "human";
}
function contentText(message) {
  if (!Array.isArray(message?.content)) return "";
  return message.content.map((p) => (typeof p?.text === "string" ? p.text : "")).join("\n");
}
function makeState() {
  let seq = 0;
  return {
    needs: new Map(), facts: new Map(), injections: new Map(),
    turnNewNeeds: 0, step: 1, turn: 1, epoch: 0,
    nextId(prefix) { return prefix + "-r" + (++seq); }
  };
}
const TOOL_TRIGGER = /烧录|flash|配置|config|版本|firmware|固件|com\d+|串口/i;

const picked = pickSessions(sessionsRoot, { perWorkspace: perWorkspace || 1000 });
const files = maxSessions > 0 ? picked.slice(0, maxSessions) : picked;
const needRows = [];
const stepRows = [];
const sessionRows = [];
const retrievalCache = new Map();
let retrievalCount = 0;

async function retrieveFor(project, scope, need) {
  if (!retrieve || !project || retrievalCount >= maxRetrievals) return null;
  const query = buildQuery(need);
  const key = scope + "|" + query;
  if (retrievalCache.has(key)) return retrievalCache.get(key);
  retrievalCount++;
  const started = Date.now();
  let payload = null, error = null;
  try {
    payload = await clientFor(project).find(query, { targetUri: scope, limit: maxTopics, readContent: true, timeoutMs: 15000 });
  } catch (e) { error = String(e?.message ?? e); }
  const durationMs = Date.now() - started;
  const raw = payload?.result?.memories ?? payload?.result?.items ?? payload?.data?.item ?? [];
  const items = (Array.isArray(raw) ? raw : []).filter((it) => isWithinScope(String(it?.uri ?? ""), scope));
  const candidates = [];
  const seen = new Set();
  const topics = [];
  for (const item of items) {
    const text = String(item?.content ?? item?.abstract ?? "");
    const uri = String(item.uri);
    let mtimeMs = null;
    try { mtimeMs = statSync(join(vikingRoot, "default", "user", "admin", "memories", "topics", project, basename(uri))).mtimeMs; } catch {}
    topics.push({ uri, score: item.score ?? null, chars: text.length, mtimeMs });
    const doc = parseTopicsDocument(text, { uri, docRevision: sha1(text), scopeUri: scope });
    for (const fact of doc.facts ?? []) {
      if (seen.has(fact.id)) continue;
      seen.add(fact.id);
      candidates.push(fact);
    }
  }
  const graph = new FactGraph();
  for (const fact of candidates) graph.addFact(fact);
  let selection = { decision: "abstain", groups: [], abstained: [] };
  try {
    selection = select({
      needs: [need], candidatesFor: () => candidates, graph,
      runtimeFacts: { platform: process.platform, scopeUri: scope, knownFactIds: new Set() }, config: configFor(project)
    });
  } catch (e) { error = error ?? String(e?.message ?? e); }
  const chosen = selection.groups.flatMap((g) => g.facts);
  const out = { query, candidates, chosen, selection, topics, durationMs, error, tokens: chosen.reduce((n, f) => n + estimateText(f.statement), 0) };
  retrievalCache.set(key, out);
  return out;
}

for (const entry of files) {
  if (!projectFor(entry.workspace)) continue;
  const project = projectFor(entry.workspace);
  let parsed;
  try { parsed = parseSessionFile(entry.file); } catch (e) { sessionRows.push({ session: entry.session, workspace: entry.workspace, error: String(e.message) }); continue; }
  const config = configFor(project);
  const state = makeState();
  const rejections = [];
  const detector = new NeedDetector({ config, logger: (k, f) => { if (k === "need_rejected") rejections.push(f); } });
  let step = 1, turn = 1, stepAdmitted = 0, stepStimuli = 0;
  let lastStepStartTime = null;
  const startTime = parsed.events[0]?.time ?? null;
  const endTime = parsed.events.at(-1)?.time ?? null;
  const flushStep = () => {
    if (stepStimuli > 0) stepRows.push({ session: entry.session, project, step, turn, admitted: stepAdmitted, stimuli: stepStimuli, time: lastStepStartTime });
    stepAdmitted = 0; stepStimuli = 0;
  };
  for (const event of parsed.events) {
    const data = event.data ?? {};
    if (typeof data.step === "number" && data.step !== step) { flushStep(); step = data.step; }
    if (typeof data.turn === "number" && data.turn !== turn) { turn = data.turn; state.turnNewNeeds = 0; }
    if (event.type === "step/start") { flushStep(); step = data.step ?? step; turn = data.turn ?? turn; lastStepStartTime = event.time ?? null; }
    if (event.type === "step/end") { flushStep(); }
    state.step = step; state.turn = turn;
    if ((event.type === "user/message" || event.type === "developer/message") && event.surfaceOp === "append") {
      const msg = data;
      if (msg?.source?.kind !== "user") continue;
      const text = contentText(msg);
      if (!text.trim()) continue;
      stepStimuli++;
      const cls = messageClass(text);
      const stimulus = { type: "user-message", text, entities: extractEntities(text), confidence: 0.7 };
      const admitted = detector.detectAndAdmit(stimulus, state);
      stepAdmitted += admitted.length;
      for (const n of admitted) {
        const row = { session: entry.session, project, step, turn, at: event.time, stimulusType: "user-message", messageClass: cls, stimulusChars: text.length, stimulusFull: text.slice(0, 4000), need: n, questionFull: n.question, question160: n.question.slice(0, 160) };
        needRows.push(row);
      }
    }
    if (event.type === "tool/call") {
      if (data.callId) callNames.set(data.callId, data.name);
      const args = typeof data.arguments === "string" ? data.arguments : JSON.stringify(data.arguments ?? {});
      const text = (data.name + " " + args).slice(0, 500);
      if (!TOOL_TRIGGER.test(text)) continue;
      stepStimuli++;
      const entities = extractEntities(text);
      const newEntities = entities.filter((e) => !(state.entities ?? []).includes(e));
      // Production omits newEntities, so R5 cannot fire. Keep both for diagnosis.
      const stimulus = { type: "tool-start", text, tool: data.name, entities, repeated: false, confidence: 0.55 };
      const admitted = detector.detectAndAdmit(stimulus, state);
      stepAdmitted += admitted.length;
      for (const n of admitted) needRows.push({ session: entry.session, project, step, turn, at: event.time, stimulusType: "tool-start", stimulusChars: text.length, stimulusFull: text, newEntities, need: n, questionFull: n.question, question160: n.question.slice(0, 160) });
      if (newEntities.length) {
        const would = detector.detect({ ...stimulus, newEntities }, state);
        if (would.length) stepRows.push({ session: entry.session, project, step, turn, kind: "R5_would_fire", newEntities, text: text.slice(0, 200) });
      }
    }
    if (event.type === "tool/result") {
      const msg = data.message ?? {};
      const text = contentText(msg);
      const isError = Boolean(msg.isError) || data.error != null || looksLikeFailure(text);
      stepStimuli++;
      const errorEntities = extractEntities(text.slice(0, 800)).filter((e) => /[0-9]/.test(e) || /[\/._-]/.test(e) || /[A-Z].*[A-Z]/.test(e) || /[\u4e00-\u9fff]/.test(e));
      const stimulus = { type: "tool-result", text: text.slice(0, 800), tool: callNames.get(data.message?.source?.callId ?? data.callId) ?? null, isError, empty: !text.trim(), entities: errorEntities.slice(0, 8), confidence: 0.75 };
      const admitted = detector.detectAndAdmit(stimulus, state);
      stepAdmitted += admitted.length;
      for (const n of admitted) needRows.push({ session: entry.session, project, step, turn, at: event.time, stimulusType: "tool-result", tool: stimulus.tool, isError, empty: stimulus.empty, stimulusChars: text.length, stimulusFull: text.slice(0, 4000), need: n, questionFull: n.question, question160: n.question.slice(0, 160) });
    }
  }
  flushStep();
  sessionRows.push({ session: entry.session, workspace: entry.workspace, project, startTime, endTime, events: parsed.events.length, needs: needRows.filter((r) => r.session === entry.session).length, rejections });
}

const summary = {
  generatedAt: new Date().toISOString(),
  kind: "production-faithful need replay",
  sessions: sessionRows.length,
  needs: needRows.length,
  byStimulus: {}, byRule: {}, byProject: {}, byClass: {},
  rejections: {},
  injection: 0, abstain: 0, retrieved: 0,
  stepsWithStimuli: stepRows.filter((r) => r.kind !== "R5_would_fire").length,
  stepsWithoutAdmission: stepRows.filter((r) => r.kind !== "R5_would_fire" && r.admitted === 0).length,
  r5WouldFire: stepRows.filter((r) => r.kind === "R5_would_fire").length
};
for (const r of needRows) {
  summary.byStimulus[r.stimulusType] = (summary.byStimulus[r.stimulusType] || 0) + 1;
  summary.byRule[r.need.ruleId] = (summary.byRule[r.need.ruleId] || 0) + 1;
  summary.byProject[r.project] = (summary.byProject[r.project] || 0) + 1;
  const cls = r.messageClass ?? (r.stimulusType === "tool-result" ? "tool" : "tool-start");
  summary.byClass[cls] = (summary.byClass[cls] || 0) + 1;
}
for (const s of sessionRows) for (const r of s.rejections ?? []) summary.rejections[r.reason] = (summary.rejections[r.reason] || 0) + 1;

const details = [];
for (const row of needRows) {
  const result = await retrieveFor(row.project, configFor(row.project).scope.scopeUri, row.need);
  if (!result) { details.push({ ...row, retrieval: null }); continue; }
  summary.retrieved++;
  summary.injection += result.selection.decision === "inject" ? 1 : 0;
  summary.abstain += result.selection.decision === "abstain" ? 1 : 0;
  details.push({
    ...row,
    retrieval: {
      query: result.query, topics: result.topics, candidates: result.candidates.length,
      gate: result.selection.abstained?.[0]?.reason ?? null,
      decision: result.selection.decision,
      facts: result.chosen.map((f) => ({ id: f.nativeId ?? f.id, statement: f.statement })),
      tokens: result.tokens, durationMs: result.durationMs, error: result.error
    }
  });
}

mkdirSync(join(root, "eval", "results"), { recursive: true });
const jsonPath = join(root, "eval", "results", resultName + ".json");
writeFileSync(jsonPath, JSON.stringify({ summary, sessions: sessionRows, steps: stepRows, needs: details }, null, 2), "utf8");
console.log(JSON.stringify({ jsonPath, summary }, null, 2));
