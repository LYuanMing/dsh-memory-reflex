import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import zlib from "node:zlib";

const ZSTD_MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd]);

/** Decode a DSH session log: zstd frames concatenated without a container. */
export function decodeZstdFrames(buf) {
  const offsets = [];
  for (let i = 0; i <= buf.length - 4; i++) {
    if (buf[i] === 0x28 && buf[i + 1] === 0xb5 && buf[i + 2] === 0x2f && buf[i + 3] === 0xfd) offsets.push(i);
  }
  if (!offsets.length) throw new Error("no zstd frame found");
  let text = "";
  for (let i = 0; i < offsets.length; i++) {
    const start = offsets[i];
    const end = i + 1 < offsets.length ? offsets[i + 1] : buf.length;
    text += zlib.zstdDecompressSync(buf.subarray(start, end)).toString("utf8");
  }
  return { text, frames: offsets.length };
}

export function parseSessionFile(path) {
  const { text, frames } = decodeZstdFrames(readFileSync(path));
  const events = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    try { events.push(JSON.parse(line)); } catch { /* truncated tail */ }
  }
  return { frames, events };
}

function textOf(content) {
  if (!Array.isArray(content)) return "";
  return content.filter((c) => c && (c.type === "text" || typeof c.text === "string"))
    .map((c) => String(c.text ?? "")).join("\n");
}

/**
 * Reduce a session log to the stimuli the reactor actually sees:
 * real user messages (source.kind === "user") and tool results. Runtime
 * context, skill catalogs and plugin injections are excluded by that filter.
 */
export function stimuliFromEvents(events) {
  const callNames = new Map();
  const out = [];
  const signatures = new Set();
  let step = 0;
  let turn = 0;
  for (const ev of events) {
    if (ev.type === "turn/start") { turn += 1; step = 0; }
    if (ev.type === "step/start") step += 1;
    if (ev.type === "tool/call") {
      const d = ev.data ?? {};
      const id = d.callId ?? d.id ?? d.message?.toolCallId;
      const name = d.name ?? d.tool ?? d.message?.name ?? null;
      if (id) callNames.set(id, name);
      out.push({
        type: "tool-start", text: String(d.arguments ?? d.message?.arguments ?? ""),
        tool: name, args: String(d.arguments ?? ""), seq: ev.seq ?? null, turn, step
      });
      continue;
    }
    if (ev.type === "user/message") {
      const msg = ev.data ?? {};
      if (msg.source?.kind !== "user") continue;
      const text = textOf(msg.content);
      if (!text.trim()) continue;
      out.push({ type: "user-message", text, seq: ev.seq ?? null, turn, step });
      continue;
    }
    if (ev.type === "tool/result") {
      const msg = ev.data?.message ?? {};
      const text = textOf(msg.content);
      const callId = msg.toolCallId ?? ev.data?.callId ?? null;
      const tool = callId ? callNames.get(callId) ?? null : null;
      const sig = text.toLowerCase().replace(/[0-9a-f]{8,}/g, "x").replace(/\d+/g, "n").slice(0, 200);
      out.push({
        type: "tool-result", text, tool, isError: Boolean(msg.isError),
        empty: !text.trim(), repeated: signatures.has(sig),
        seq: ev.seq ?? null, turn, step
      });
      signatures.add(sig);
    }
  }
  return out;
}

/** Deterministic session sample across workspaces, bounded by size. */
export function pickSessions(root, { perWorkspace = 4, minBytes = 15_000, maxBytes = 2_000_000, only = null } = {}) {
  const picked = [];
  const workspaces = readdirSync(root).filter((d) => {
    try { return statSync(join(root, d)).isDirectory(); } catch { return false; }
  }).sort();
  for (const ws of workspaces) {
    const dir = join(root, ws);
    const candidates = [];
    for (const name of readdirSync(dir).sort()) {
      const file = join(dir, name, "session.v4.jsonl.zstd");
      try {
        const st = statSync(file);
        if (st.size >= minBytes && st.size <= maxBytes && (!only || only.has(name))) candidates.push({ workspace: ws, session: name, file, bytes: st.size });
      } catch { /* not a session directory */ }
    }
    if (!candidates.length) continue;
    if (only) { picked.push(...candidates); continue; }
    const stride = Math.max(1, Math.floor(candidates.length / perWorkspace));
    for (let i = 0; i < candidates.length && picked.filter((p) => p.workspace === ws).length < perWorkspace; i += stride) {
      picked.push(candidates[i]);
    }
  }
  return picked;
}
