import { sha1 } from "../util/hash.mjs";
import { extractEntities } from "../facts/parser.mjs";
import { clip, looksLikeFailure } from "../util/text.mjs";

const MAX_ENTITIES = 32;
const MAX_TOPICS = 32;
const MAX_TOOLS = 3;

export function noteUserText(state, text, step = state.step) {
  const body = String(text ?? "").trim();
  if (!body) return;
  if (!state.taskSummary || state.taskSummaryTurn !== state.turn) {
    state.taskSummary = clip(body, 200);
    state.taskSummaryTurn = state.turn;
  }
  rememberEntities(state, body);
  state.step = Math.max(state.step, step ?? 0);
}

export function noteToolStart(state, exec) {
  if (!state.recentTools) state.recentTools = [];
  const args = typeof exec?.arguments === "string" ? exec.arguments : JSON.stringify(exec?.arguments ?? {});
  state.recentTools.push({
    name: String(exec?.name ?? "unknown"),
    argsDigest: sha1(args).slice(0, 8),
    ok: null,
    callId: exec?.callId ?? null,
    atStep: state.step
  });
  if (state.recentTools.length > MAX_TOOLS) state.recentTools.shift();
  rememberEntities(state, args);
}

export function noteToolResult(state, result, text) {
  const error = Boolean(result?.isError) || looksLikeFailure(String(text ?? ""));
  const latest = state.recentTools?.[state.recentTools.length - 1];
  if (latest && latest.ok == null) latest.ok = !error;
  if (error) state.lastError = { text: clip(String(text ?? "").slice(0, 300), 200), atStep: state.step };
}

export function rememberEntities(state, text) {
  if (!state.entities) state.entities = new Set();
  for (const e of extractEntities(String(text ?? ""))) {
    if (state.entities.size >= MAX_ENTITIES) break;
    state.entities.add(e);
  }
}

export function rememberTopicUris(state, items = []) {
  if (!state.knownTopicUris) state.knownTopicUris = new Set();
  for (const item of items) {
    if (!item?.uri) continue;
    if (state.knownTopicUris.size >= MAX_TOPICS) break;
    state.knownTopicUris.add(item.uri);
  }
}

export function cognitiveContext(state, { project = null, contextWindow = null } = {}) {
  const injected = [];
  for (const rec of state.injections?.values?.() ?? []) {
    if (rec.compacted) continue;
    for (const f of rec.facts ?? []) if (f?.id) injected.push(f);
  }
  const pressure = Number.isFinite(state.pressureTokens) && Number.isFinite(contextWindow) && contextWindow > 0
    ? state.pressureTokens / contextWindow
    : null;
  return {
    agentId: state.agentId,
    sessionId: state.sessionId,
    contextEpoch: state.epoch,
    step: state.step,
    project,
    taskSummary: state.taskSummary ?? "",
    recentTools: (state.recentTools ?? []).map((t) => ({ name: t.name, argsDigest: t.argsDigest, ok: t.ok })),
    lastError: state.lastError ?? null,
    entities: [...(state.entities ?? [])],
    openNeeds: [...(state.needs?.values?.() ?? [])].filter((n) => n.status === "open").map((n) => ({ id: n.id, kind: n.kind, gap: n.gap?.type, blocking: n.blocking })),
    injectedFacts: injected.map((f) => f.id),
    pressureRatio: pressure,
    knownTopicUris: [...(state.knownTopicUris ?? [])]
  };
}

export function summarizeContext(ctx) {
  return {
    taskSummary: ctx.taskSummary,
    recentTools: ctx.recentTools,
    lastError: ctx.lastError,
    entities: ctx.entities.slice(0, 12),
    openNeeds: ctx.openNeeds.length,
    injectedFacts: ctx.injectedFacts.length,
    pressureRatio: ctx.pressureRatio,
    knownTopicUris: ctx.knownTopicUris.length
  };
}
