import { randomUUID } from "node:crypto";
import { appendFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

// Eval-only baseline D: after every tool result, retrieve from OpenViking and
// inject the raw topic snippets at the next pre-step. No need detection, no
// grounding, no gain, no budget. It exists to compare "retrieve after every
// tool" against Reflex; it is never loaded in production.

export const name = "d-arm-indiscriminate-recall";

function textOf(result) {
  const parts = [];
  for (const item of result?.content ?? []) {
    if (typeof item?.text === "string") parts.push(item.text);
    else if (typeof item === "string") parts.push(item);
  }
  return parts.join("\n");
}

function snippet(memory, maxChars) {
  const text = String(memory?.content ?? memory?.abstract ?? "").replace(/\s+/g, " ").trim();
  const title = String(memory?.uri ?? "").split("/").filter(Boolean).pop() ?? "topic";
  return title + ": " + text.slice(0, maxChars);
}

export function apply(ctx, config = {}) {
  const baseUrl = String(config.baseUrl ?? "http://127.0.0.1:1934").replace(/\/$/, "");
  const apiKeyEnv = config.apiKeyEnv ?? "OPENVIKING_API_KEY";
  const scopeUri = config.scopeUri ?? "viking://user/admin/memories/topics/openviking/";
  const maxTopics = Number(config.maxTopics ?? 5);
  const maxChars = Number(config.maxChars ?? 400);
  const timeoutMs = Number(config.timeoutMs ?? 8000);
  const pending = new Map();
  const auditDir = config.auditDir ? String(config.auditDir) : null;
  if (auditDir) { try { mkdirSync(auditDir, { recursive: true }); } catch { /* ignore */ } }
  function log(kind, fields) {
    if (!auditDir) return;
    try { appendFileSync(join(auditDir, "d-arm.jsonl"), JSON.stringify({ ts: new Date().toISOString(), kind, ...fields }) + "\n"); } catch { /* ignore */ }
  }

  async function retrieve(query) {
    const key = process.env[apiKeyEnv];
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(baseUrl + "/api/v1/search/find", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: "Bearer " + String(key ?? "") },
        body: JSON.stringify({ query: String(query).slice(0, 500), target_uri: scopeUri, limit: maxTopics, read_content: true, context_type: "memory" }),
        signal: controller.signal
      });
      if (!response.ok) return [];
      const payload = await response.json();
      const memories = payload?.result?.memories ?? payload?.result?.items ?? payload?.data?.item ?? [];
      return memories.map((memory) => snippet(memory, maxChars)).filter((line) => line.length > 4).slice(0, maxTopics);
    } catch { return []; } finally { clearTimeout(timer); }
  }

  ctx.on("tools/result", (exec, result) => {
    const agentId = exec?.agent?.id ?? exec?.agent?.session?.id ?? "unknown";
    const query = String(exec?.name ?? "tool") + " " + textOf(result).slice(0, 300);
    log("tool_result", { agentId, tool: String(exec?.name ?? "tool"), chars: textOf(result).length });
    const task = retrieve(query);
    const list = pending.get(agentId) ?? [];
    list.push(task);
    pending.set(agentId, list);
  });

  ctx.on("agent/pre-step", async (payload, next) => {
    const decision = await next();
    if (decision?.kind !== "enter") return decision;
    const agentId = payload?.agent?.id ?? payload?.agent?.session?.id ?? "unknown";
    const tasks = pending.get(agentId) ?? [];
    if (!tasks.length) return decision;
    pending.delete(agentId);
    const blocks = [];
    for (const task of tasks) {
      const lines = await task;
      if (lines.length) { blocks.push(lines.join("\n")); log("retrieved", { agentId, lines: lines.length, chars: lines.join("\n").length }); }
    }
    if (!blocks.length) return decision;
    const text = "<indiscriminate-recall>\n" + blocks.join("\n---\n").slice(0, 2400) + "\n</indiscriminate-recall>";
    const message = {
      id: "d-arm-" + randomUUID(),
      role: "user",
      source: { kind: "plugin:d-arm-indiscriminate-recall" },
      content: [{ type: "text", text }]
    };
    log("injected", { agentId, messageId: message.id, chars: text.length, blocks: blocks.length });
    return { ...decision, messages: [...(decision.messages ?? []), message] };
  });
}
