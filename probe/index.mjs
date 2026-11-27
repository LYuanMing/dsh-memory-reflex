import { appendFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { randomUUID } from "node:crypto";

export const name = "reflex-probe";

const MAX = 400;
const clip = (v) => {
  const s = typeof v === "string" ? v : JSON.stringify(v);
  return s && s.length > MAX ? s.slice(0, MAX) + "…" : s;
};

export function apply(ctx, config = {}) {
  const logPath = config.logPath || "D:/OpenVikingData/_work/probe/events.jsonl";
  mkdirSync(dirname(logPath), { recursive: true });
  const state = { injected: null, seq: 0 };
  const log = (ev, data = {}) => {
    try {
      appendFileSync(logPath, JSON.stringify({ t: new Date().toISOString(), seq: ++state.seq, ev, ...data }) + "\n");
    } catch {}
  };
  const msgSummary = (m) => m && ({
    id: m.id, role: m.role, kind: m.source?.kind, plugin: m.source?.plugin,
    parts: Array.isArray(m.content) ? m.content.map(p => p.type + ":" + clip(p.text ?? "")) : null,
  });
  log("apply", { configKeys: Object.keys(config) });

  ctx.on("agent/created", async (payload) => {
    try { log("agent/created", { keys: Object.keys(payload || {}), source: payload?.source, agentId: payload?.agent?.id }); } catch {}
    return undefined;
  });

  ctx.on("agent/pre-step", async (payload, next) => {
    try {
      log("pre-step:before", {
        keys: Object.keys(payload || {}), turn: payload?.turn, step: payload?.step,
        agentId: payload?.agent?.id, hasSignal: !!payload?.signal,
        messages: (payload?.messages || []).map(msgSummary),
        hasInjected: !!state.injected && (payload?.messages || []).some(m => m.id === state.injected),
      });
    } catch {}
    const decision = await next();
    try {
      log("pre-step:decision", { kind: decision?.kind, startsRequestSeries: decision?.startsRequestSeries, messages: (decision?.messages || []).map(msgSummary) });
    } catch {}
    if (config.inject && decision?.kind === "enter" && !state.injected) {
      try {
        const id = "probe-" + randomUUID();
        const marker = { id, role: "user", content: [{ type: "text", text: "[reflex-probe] injected marker " + id }], source: { kind: "plugin:reflex-probe", plugin: "reflex-probe" } };
        state.injected = id;
        log("inject:prepared", { id, turn: payload?.turn, step: payload?.step });
        const out = { ...decision, messages: [...decision.messages, marker] };
        log("inject:submitted", { id, decisionMessages: out.messages.length });
        return out;
      } catch (error) {
        log("inject:error", { error: String(error?.message || error) });
      }
    }
    return decision;
  });

  ctx.on("tools/pre-execute", async (exec, next) => {
    try { log("tools/pre-execute", { keys: Object.keys(exec || {}), tool: exec?.name || exec?.tool?.name, callId: exec?.callId, args: clip(exec?.arguments ?? exec?.input ?? exec?.args) }); } catch {}
    return next();
  });

  ctx.on("tools/result", (exec, result) => {
    try { log("tools/result", { tool: exec?.name || exec?.tool?.name, callId: exec?.callId, resultKeys: result && Object.keys(result), ok: result?.ok, error: clip(result?.error), output: clip(result?.output ?? result?.content) }); } catch {}
  });

  ctx.on("tools/post-execute", async (exec, result, next) => {
    const decision = await next();
    try { log("tools/post-execute", { tool: exec?.name || exec?.tool?.name, decisionKeys: decision && Object.keys(decision), contexts: decision?.additionalContexts?.length ?? null }); } catch {}
    return decision;
  });

  ctx.on("agent/turn-stopping", async (payload) => {
    try { log("agent/turn-stopping", { keys: Object.keys(payload || {}), turn: payload?.turn, agentId: payload?.agent?.id }); } catch {}
  });

  ctx.on("session/event", (session, event) => {
    try {
      const d = event?.data;
      const isMsg = typeof event?.type === "string" && event.type.endsWith("/message");
      log("session/event", {
        type: event?.type, sessionId: session?.id,
        eventKeys: event && Object.keys(event),
        dataKeys: d && Object.keys(d),
        message: isMsg ? msgSummary(d) : undefined,
        surfaceOp: event?.surfaceOp,
        persisted: !!state.injected && (d?.id === state.injected),
        seq: event?.seq,
      });
    } catch {}
  });

  ctx.on("agent/session-start", (payload) => {
    try { log("agent/session-start", { keys: Object.keys(payload || {}), source: payload?.source }); } catch {}
  });

  ctx.on("agent/disposed", (payload) => {
    try { log("agent/disposed", { keys: Object.keys(payload || {}), agentId: payload?.agent?.id }); } catch {}
  });

  ctx.effect(() => () => log("dispose"), "reflex-probe.dispose");
}
