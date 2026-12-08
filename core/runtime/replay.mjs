import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MemoryReflexApp } from "./app.mjs";
import { normalizeConfig } from "../config/schema.mjs";

// A frozen trace is a list of turns whose only external input is the fact pool
// that retrieval would have returned at that step. Replaying it in shadow and
// active modes gives both selectors exactly the same observations: no
// injection from the previous replay leaks into the next one.
const DEFAULT_SCOPE = "viking://user/admin/memories/topics/replay/";

function fixtureFact(raw, index) {
  const id = raw.id ?? "F" + String(index + 1).padStart(3, "0");
  const statement = raw.statement ?? "";
  return {
    id,
    revision: raw.revision ?? "replay-r1",
    native: raw.native ?? true,
    statement,
    tags: raw.tags ?? ["已验证"],
    evidenceLevel: raw.evidenceLevel ?? "verified",
    evidenceLevels: raw.evidenceLevels ?? ["verified"],
    evidenceStatus: raw.evidenceStatus ?? "verified",
    conditions: raw.conditions ?? [],
    exceptions: raw.exceptions ?? [],
    answersGap: raw.answersGap ?? ["parameter"],
    entities: raw.entities ?? [],
    relations: raw.relations ?? [],
    requires: raw.requires ?? [],
    sourceUri: raw.sourceUri ?? DEFAULT_SCOPE,
    scopeUri: raw.scopeUri ?? DEFAULT_SCOPE,
    docRevision: raw.docRevision ?? "replay-doc-1",
    span: raw.span ?? null,
    negation: raw.negation ?? false,
    hedge: raw.hedge ?? false,
    fetchedAt: raw.fetchedAt ?? 0
  };
}

function configFor(mode, auditDir) {
  return normalizeConfig({
    mode,
    scope: { project: "replay" },
    retrieval: { route: "find" },
    runtimeInjection: { enabled: true, defaultEnabled: true },
    audit: { dir: auditDir },
    shadow: { logPath: join(auditDir, "shadow.jsonl") },
    persistence: { enabled: false }
  });
}

function userMessage(step, text) {
  return { id: "replay-user-" + step, role: "user", source: { kind: "user" }, content: [{ type: "text", text }] };
}

function selectionOf(events) {
  const decision = [...events].reverse().find((entry) => entry.kind === "pre_step_decision");
  if (!decision) return null;
  return {
    decision: decision.fields.decision,
    facts: [...new Set(decision.fields.groups.flatMap((group) => group.facts))].sort(),
    groups: decision.fields.groups.map((group) => ({ need: group.need, facts: [...group.facts].sort() }))
  };
}

async function runOne(trace, sessionId, mode, auditDir) {
  const events = [];
  let current = [];
  const router = {
    recall: async () => ({
      route: "B",
      items: current.map((fact) => ({ uri: fact.sourceUri })),
      documents: current.length ? [{ uri: current[0].sourceUri, parsed: { facts: current } }] : [],
      errors: [],
      degraded: false
    })
  };
  const app = new MemoryReflexApp(
    { get: () => null },
    configFor(mode, auditDir),
    { router, decisionLogger: { write: (kind, fields) => events.push({ kind, fields }) } }
  );
  const agent = { id: sessionId };
  await app.onAgentCreated(agent, "replay");
  const steps = [];
  for (const [index, step] of trace.steps.entries()) {
    const stepNumber = step.step ?? index + 1;
    const text = step.text ?? "";
    const user = userMessage(stepNumber, text);
    current = (step.facts ?? []).map(fixtureFact);
    const decision = await app.onPreStep(
      { agent, turn: step.turn ?? stepNumber, step: stepNumber, messages: [user] },
      { kind: "enter", messages: [user] }
    );
    const selection = selectionOf(events);
    if (mode === "active") {
      const injected = (decision.messages ?? []).find((message) => message.source?.kind === "plugin:dsh-memory-reflex");
      if (injected) {
        app.onSessionEvent({ id: sessionId }, {
          type: "user/message",
          seq: 1000 + index,
          surfaceOp: "append",
          data: { id: injected.id, role: "user", source: injected.source, content: injected.content }
        });
      }
    }
    steps.push({ step: stepNumber, text, ...selection });
  }
  return steps;
}

export async function replayTrace(trace, options = {}) {
  const sessionId = trace.sessionId ?? "session-replay";
  const root = options.auditDir ?? mkdtempSync(join(tmpdir(), "reflex-replay-"));
  const shadow = await runOne(trace, sessionId, "shadow", join(root, "shadow"));
  const active = await runOne(trace, sessionId, "active", join(root, "active"));
  const steps = shadow.map((shadowStep, index) => {
    const activeStep = active[index];
    const equal = shadowStep.decision === activeStep.decision
      && shadowStep.facts.join(",") === activeStep.facts.join(",");
    return { step: shadowStep.step, text: shadowStep.text, shadow: shadowStep, active: activeStep, equal };
  });
  const mismatches = steps.filter((step) => !step.equal).map((step) => step.step);
  return { ok: mismatches.length === 0, sessionId, auditDir: root, steps, mismatches };
}

export function renderReplay(result) {
  const lines = [
    `frozen-trace replay: ${result.ok ? "OK" : "MISMATCH"} (${result.steps.length} steps)`,
    `session: ${result.sessionId}`,
    ""
  ];
  for (const step of result.steps) {
    const facts = step.shadow.facts.length ? step.shadow.facts.join(",") : "-";
    lines.push(`step ${step.step}: shadow=${step.shadow.decision}[${facts}] active=${step.active.decision}[${step.active.facts.join(",") || "-"}] ${step.equal ? "equal" : "DIFF"} | ${step.text}`);
  }
  if (!result.ok) lines.push("", "mismatched steps: " + result.mismatches.join(", "));
  return lines.join("\n") + "\n";
}
