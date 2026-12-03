import { randomUUID } from "node:crypto";
import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { bigramContainment } from "../core/util/text.mjs";

// Eval-only baseline D: after every tool result, retrieve from the frozen
// decision index and inject the top raw facts. No need detection, no grounding,
// no gain, no budget. Never loaded in production.

export const name = "d-arm-decision-recall";

function textOf(result) {
  const parts = [];
  for (const item of result?.content ?? []) {
    if (typeof item?.text === "string") parts.push(item.text);
    else if (typeof item === "string") parts.push(item);
  }
  return parts.join("\n");
}

export function apply(ctx, config = {}) {
  const statePath = String(config.statePath ?? "");
  const maxFacts = Number(config.maxFacts ?? 3);
  const auditDir = config.auditDir ? String(config.auditDir) : null;
  let facts = [];
  try { facts = JSON.parse(readFileSync(statePath, "utf8")).facts ?? []; } catch { facts = []; }
  if (auditDir) { try { mkdirSync(auditDir, { recursive: true }); } catch { /* ignore */ } }
  const pending = new Map();
  function log(kind, fields) {
    if (!auditDir) return;
    try { appendFileSync(join(auditDir, "d-arm.jsonl"), JSON.stringify({ ts: new Date().toISOString(), kind, ...fields }) + "\n"); } catch { /* ignore */ }
  }
  function retrieve(query) {
    return facts
      .map((fact) => ({ fact, score: bigramContainment(String(query).slice(0, 500), fact.statement ?? "") }))
      .filter((row) => row.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, maxFacts)
      .map((row) => row.fact);
  }
  ctx.on("tools/result", (exec, result) => {
    const agentId = exec?.agent?.id ?? exec?.agent?.session?.id ?? "unknown";
    const query = String(exec?.name ?? "tool") + " " + textOf(result).slice(0, 300);
    const rows = retrieve(query);
    log("tool_result", { agentId, tool: String(exec?.name ?? "tool"), chars: textOf(result).length, retrieved: rows.map((f) => f.id) });
    if (rows.length) pending.set(agentId, rows);
  });
  ctx.on("agent/pre-step", async (payload, next) => {
    const decision = await next();
    if (decision?.kind !== "enter") return decision;
    const agentId = payload?.agent?.id ?? payload?.agent?.session?.id ?? "unknown";
    const rows = pending.get(agentId) ?? [];
    if (!rows.length) return decision;
    pending.delete(agentId);
    const text = "<indiscriminate-decision-recall>\n" + rows.map((f) => String(f.nativeId ?? f.id) + ": " + String(f.statement ?? "")).join("\n").slice(0, 1600) + "\n</indiscriminate-decision-recall>";
    const message = { id: "d-arm-" + randomUUID(), role: "user", source: { kind: "plugin:d-arm-decision-recall" }, content: [{ type: "text", text }] };
    log("injected", { agentId, messageId: message.id, facts: rows.map((f) => f.id), chars: text.length });
    return { ...decision, messages: [...(decision.messages ?? []), message] };
  });
}
