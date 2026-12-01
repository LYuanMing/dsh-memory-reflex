/**
 * SIGKILL-window recovery (D-034).
 *
 * The plugin persists its snapshot right after the host publishes the injected
 * message (txn_persisted -> state_saved, ~5 ms apart in a live run). A kill in
 * that window leaves the message permanently in the session surface but no
 * snapshot, so a resumed process would treat the fact as unknown and inject it
 * again. The session log is the durable record; rebuild the minimum state from
 * the plugin's own earlier blocks instead of trusting memory.
 *
 * Only blocks written by this plugin are read. Nothing here mutates the session
 * or re-interprets user content as instruction.
 */
import { estimateText } from "../tokens/estimate.mjs";

export const REFLEX_SOURCE_KIND = "plugin:dsh-memory-reflex";

const NEED_RE = /<need id="([^"]+)"/g;
const FACT_RE = /\[(F[0-9]{3,})\s*[|｜]/g;
const FACT_LINE_RE = /^-\s*\[(F[0-9]{3,})\s*[|｜][^\]]*\]\s*(.+)$/gm;
const EPOCH_RE = /<memory-reflex epoch="(\d+)"/;

export function textOfMessage(message) {
  const parts = message?.content;
  if (typeof parts === "string") return parts;
  if (!Array.isArray(parts)) return "";
  return parts.map((p) => (typeof p === "string" ? p : (p?.text ?? ""))).join("");
}

export function recoverSurfaceInjections(state, log, { limit = 64 } = {}) {
  const events = Array.isArray(log) ? log : [];
  const recovered = [];
  // A later compaction replaces a seq range; an injected message inside that
  // range is no longer visible even though its append event remains in the log.
  const shadowedRanges = events
    .filter((event) => event?.surfaceOp && typeof event.surfaceOp === "object" && event.surfaceOp.op === "replace")
    .map((event) => [Number(event.surfaceOp.startSeq), Number(event.surfaceOp.endSeq)])
    .filter(([start, end]) => Number.isFinite(start) && Number.isFinite(end));
  for (const event of events.slice(-4000)) {
    const message = event?.data ?? event;
    if (!message || message.source?.kind !== REFLEX_SOURCE_KIND) continue;
    if (!message.id) continue;
    if (event?.surfaceOp && typeof event.surfaceOp === "object") continue;
    const seq = Number.isFinite(event?.seq) ? event.seq : null;
    if (seq !== null && shadowedRanges.some(([start, end]) => seq >= start && seq <= end)) continue;
    const text = textOfMessage(message);
    if (!text.includes("memory-reflex")) continue;
    const needIds = [...text.matchAll(NEED_RE)].map((m) => m[1]);
    const nativeIds = [...new Set([...text.matchAll(FACT_RE)].map((m) => m[1]))];
    const statements = new Map();
    for (const m of text.matchAll(FACT_LINE_RE)) {
      if (!statements.has(m[1])) statements.set(m[1], m[2].trim());
    }
    const epochMatch = text.match(EPOCH_RE);
    const record = {
      id: "recovered:" + message.id,
      needId: needIds[0] ?? null,
      needIds,
      messageId: message.id,
      seq,
      tokens: estimateText(text),
      facts: nativeIds.map((nativeId) => ({ id: null, nativeId, statement: statements.get(nativeId) ?? null })),
      recovered: true,
      epoch: epochMatch ? Number(epochMatch[1]) : null,
      turn: null,
      step: null
    };
    if (!state.injections.has(record.id)) {
      state.injections.set(record.id, record);
      state.injectedSeqs.set(message.id, record.seq);
      recovered.push(record);
    }
    if (recovered.length >= limit) break;
  }
  return recovered;
}
