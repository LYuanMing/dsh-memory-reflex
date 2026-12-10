import { shortHash } from "../util/hash.mjs";

export const NEED_STATES = Object.freeze(["open", "partially_satisfied", "satisfied", "expired", "cancelled"]);
export const TASK_STATES = Object.freeze(["scheduled", "running", "ready", "consumed", "discarded", "cancelled", "expired"]);

const NEED_TRANSITIONS = Object.freeze({
  open: new Set(["partially_satisfied", "satisfied", "expired", "cancelled"]),
  partially_satisfied: new Set(["satisfied", "expired", "cancelled"]),
  satisfied: new Set([]),
  expired: new Set([]),
  cancelled: new Set([])
});
const TASK_TRANSITIONS = Object.freeze({
  scheduled: new Set(["running", "cancelled", "expired", "discarded"]),
  running: new Set(["ready", "cancelled", "expired", "discarded"]),
  ready: new Set(["consumed", "cancelled", "expired", "discarded"]),
  consumed: new Set([]),
  discarded: new Set([]),
  cancelled: new Set([]),
  expired: new Set([])
});

export function transitionNeed(need, next, fields = {}) {
  if (!need || !NEED_STATES.includes(next)) throw new Error("invalid need state: " + next);
  if (need.status === next) return need;
  const allowed = NEED_TRANSITIONS[need.status];
  if (!allowed || !allowed.has(next)) throw new Error("illegal need transition " + need.status + " -> " + next);
  need.status = next;
  Object.assign(need, fields);
  // Keep a bounded lifecycle trail so a panel or audit can show why a Need
  // closed without inventing steps. The event is the state change itself.
  if (!Array.isArray(need.events)) need.events = [];
  need.events.push({
    step: Number.isFinite(fields.step) ? fields.step : (need.updatedAtStep ?? need.createdAtStep ?? 0),
    status: next,
    reason: fields.closedBy ?? fields.reason ?? next,
    at: new Date().toISOString()
  });
  while (need.events.length > 32) need.events.shift();
  return need;
}

export function transitionTask(task, next, fields = {}) {
  if (!task || !TASK_STATES.includes(next)) throw new Error("invalid task state: " + next);
  if (task.status === next) return task;
  const allowed = TASK_TRANSITIONS[task.status];
  if (!allowed || !allowed.has(next)) throw new Error("illegal task transition " + task.status + " -> " + next);
  task.status = next;
  Object.assign(task, fields);
  return task;
}

export function ensureTask(state, id, needId) {
  let task = state.tasks.get(id);
  if (!task) task = { id, needId, status: "scheduled", createdAtStep: state.step };
  state.tasks.set(id, task);
  return task;
}

export function noteInjection(state, record) {
  if (!record?.id) return null;
  state.injections.set(record.id, record);
  return record;
}

export function markCompacted(state, startSeq, endSeq) {
  let compacted = 0;
  for (const [messageId, seq] of state.injectedSeqs) {
    if (seq >= startSeq && seq <= endSeq) {
      const rec = [...state.injections.values()].find((r) => r.messageId === messageId);
      if (rec) rec.compacted = true;
      state.injectedSeqs.delete(messageId);
      compacted++;
    }
  }
  return compacted;
}

export function markCompactedSeqs(state, seqs) {
  const set = seqs instanceof Set ? seqs : new Set(seqs ?? []);
  let compacted = 0;
  for (const [messageId, seq] of state.injectedSeqs) {
    if (!set.has(seq)) continue;
    const rec = [...state.injections.values()].find((r) => r.messageId === messageId);
    if (rec) rec.compacted = true;
    state.injectedSeqs.delete(messageId);
    compacted++;
  }
  return compacted;
}

export function recoverableNeeds(state) {
  return [...state.needs.values()].filter((n) => n.status === "open" || n.status === "partially_satisfied");
}

export function trimWorkingMemory(state, config, logger = null) {
  const limits = config.limits;
  const injectedIds = new Set();
  for (const rec of state.injections.values()) for (const f of rec.facts ?? []) if (f?.id) injectedIds.add(f.id);
  if (state.facts.size > limits.maxFactsTracked) {
    const candidates = [...state.facts.values()]
      .filter((f) => !injectedIds.has(f.id))
      .sort((a, b) => Number(a.lastUsedStep ?? -1) - Number(b.lastUsedStep ?? -1) || String(a.id).localeCompare(String(b.id)));
    for (const f of candidates) {
      if (state.facts.size <= limits.maxFactsTracked) break;
      state.facts.delete(f.id);
      logger?.("working_memory_evicted", { kind: "fact", id: f.id });
    }
  }
  if (state.needs.size > limits.maxNeeds) {
    const candidates = [...state.needs.values()]
      .filter((n) => n.status === "expired" || n.status === "satisfied" || n.status === "cancelled")
      .sort((a, b) => Number(a.createdAtStep ?? 0) - Number(b.createdAtStep ?? 0));
    for (const n of candidates) {
      if (state.needs.size <= limits.maxNeeds) break;
      state.needs.delete(n.id);
      logger?.("working_memory_evicted", { kind: "need", id: n.id });
    }
  }
  if (state.injections.size > limits.maxInjectionRecords) {
    const old = [...state.injections.values()].sort((a, b) => Number(a.seq ?? 0) - Number(b.seq ?? 0)).slice(0, state.injections.size - limits.maxInjectionRecords);
    for (const r of old) state.injections.delete(r.id);
    if (old.length) logger?.("working_memory_evicted", { kind: "injection", count: old.length });
  }
}

export function injectionMemoryId(messageId, facts) {
  return "wm-" + shortHash(String(messageId) + "|" + (facts ?? []).map((f) => f.id).join(","), 12);
}