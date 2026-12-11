import { MemoryReflexApp } from "./core/runtime/app.mjs";

export const name = "dsh-memory-reflex";

function isLoopback(req) {
  const address = req?.socket?.remoteAddress ?? "";
  return address === "127.0.0.1" || address === "::1" || address === "::ffff:127.0.0.1";
}

function sameOrigin(req) {
  const origin = req?.headers?.origin;
  if (!origin || origin === "null") return true;
  try {
    const parsed = new URL(origin);
    return parsed.host === req.headers.host;
  } catch {
    return false;
  }
}

function writeJson(res, status, value) {
  const body = JSON.stringify(value);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "content-length": Buffer.byteLength(body)
  });
  res.end(body);
}

function readJsonBody(req, limit = 4096) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new Error("body_too_large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try { resolve(JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}")); }
      catch { reject(new Error("invalid_json")); }
    });
    req.on("error", reject);
  });
}

/**
 * Register the model-facing, read-only recall tool. The host provides
 * @deepseek-ai/dsh-tools at runtime; if it is unavailable (older host, unit
 * tests), the plain definition is registered instead so the plugin still
 * loads. A tool failure must never break the session hooks.
 */
async function installRecallTool(toolCtx, app) {
  let define = (spec) => spec;
  try {
    const mod = await import("@deepseek-ai/dsh-tools");
    if (typeof mod?.defineTool === "function") define = mod.defineTool;
  } catch { /* host-provided package absent: register the plain definition */ }
  const definition = define({
    name: "memory_recall",
    description: "Search this project's read-only memory for history that may change the next technical decision: prior decisions, earlier failures, limits, retracted conclusions and counter-evidence. Returns a few facts with ids and original sources. Use it when the current context may lack project-specific background; do not use it for facts already visible. Results become part of this request, and the automatic memory path will not deliver the same facts again.",
    parameters: {
      query: {
        type: "string",
        required: true,
        description: "What to look up, in natural language (subject + decision + attribute)."
      },
      limit: {
        type: "number",
        description: "Maximum facts to return (1-8, default 4)."
      }
    },
    output: {
      schema: {
        type: "object",
        properties: {
          status: { type: "string" },
          facts: { type: "array" },
          alreadyInContext: { type: "number" },
          reason: { type: "string" }
        }
      },
      render: (_args, value) => {
        const rows = Array.isArray(value?.facts) ? value.facts : [];
        if (!rows.length) {
          return [{ type: "text", text: value?.status === "covered"
            ? "memory_recall: every matching fact is already in the current context."
            : `memory_recall: no facts returned (${value?.status ?? "empty"}${value?.reason ? ": " + value.reason : ""}).` }];
        }
        const text = rows.map((fact, index) => {
          const id = fact.nativeId || fact.factId || "fact";
          const source = fact.sourceUri ? ` source=${fact.sourceUri}` : "";
          const conditions = Array.isArray(fact.conditions) && fact.conditions.length
            ? ` conditions=${fact.conditions.join("; ")}` : "";
          const exceptions = Array.isArray(fact.exceptions) && fact.exceptions.length
            ? ` exceptions=${fact.exceptions.join("; ")}` : "";
          return `[${index + 1}] ${id} | ${fact.statement}${source}${conditions}${exceptions}`;
        }).join("\n");
        return [{ type: "text", text: "memory_recall (read-only, already in this request):\n" + text }];
      }
    },
    isConcurrencySafe: () => false,
    execute: (args, exec) => app.activeRecallTool(args, exec)
  });
  const definitions = [definition];
  if (app.config.guardrails?.enabled === true) {
    definitions.push(define({
      name: "memory_grep",
      description: "Bounded search over the staged corpus. Returns at most 20 matching lines (200 chars each) with file:line. Use this instead of grep; then read a narrow range with read(offset, limit<=300).",
      parameters: {
        pattern: { type: "string", required: true, description: "Regular expression (case-insensitive)." },
        path: { type: "string", description: "File or directory under the staged corpus." },
        include: { type: "string", description: "Optional file suffix filter, e.g. .md" }
      },
      output: {
        schema: { type: "object", properties: { status: { type: "string" }, matches: { type: "array" }, reason: { type: "string" } } },
        render: (_args, value) => {
          const rows = Array.isArray(value?.matches) ? value.matches : [];
          if (!rows.length) return [{ type: "text", text: "memory_grep: no matches (" + (value?.status ?? "empty") + ")" }];
          const body = rows.map((row) => row.path + ":" + row.line + ": " + row.text).join("\n");
          return [{ type: "text", text: body + (value?.status === "truncated" ? "\n[truncated: " + value.reason + "]" : "") }];
        }
      },
      isConcurrencySafe: () => true,
      execute: (args) => app.boundedGrep(args)
    }));
  }
  if (typeof toolCtx.effect === "function") {
    toolCtx.effect(() => {
      const unregisters = definitions.map((item) => toolCtx.tools.register(item));
      return () => { for (const unregister of unregisters) { try { unregister(); } catch { /* already gone */ } } };
    });
  } else {
    for (const item of definitions) toolCtx.tools.register(item);
  }
}

export function apply(ctx, config = {}) {
  const app = new MemoryReflexApp(ctx, config);

  // memory_recall and memory_grep are registered together. Guardrails must be
  // usable even when active recall is disabled for an experiment.
  if ((config?.activeRecall?.enabled !== false || config?.guardrails?.enabled === true) && typeof ctx.inject === "function") {
    ctx.inject(["tools"], (toolCtx) => {
      installRecallTool(toolCtx, app).catch((error) => app.recordFailure(error));
    });
  }

  ctx.on("agent/created", async (payload) => {
    try { await app.onAgentCreated(payload?.agent, payload?.source); }
    catch (error) { app.recordFailure(error); }
  });

  ctx.on("agent/pre-step", async (payload, next) => {
    const decision = await next();
    if (decision?.kind !== "enter") { app.logNonEnter(decision); return decision; }
    try { return await app.onPreStep(payload, decision); }
    catch (error) { app.recordFailure(error); return decision; }
  });

  ctx.on("tools/pre-execute", async (exec, next) => {
    // Experiment guardrails are enforced before the tool runs, not after.
    const refusal = app.guardToolCall(exec);
    if (refusal) throw new Error(refusal);
    try { await app.onToolStart(exec); } catch (error) { app.recordFailure(error); }
    return next();
  });

  ctx.on("tools/result", (exec, result) => {
    try { app.onToolResult(exec, result); } catch (error) { app.recordFailure(error); }
  });

  ctx.on("tools/post-execute", async (exec, result, next) => {
    const decision = await next();
    try { app.onPostExecute(exec, result); } catch (error) { app.recordFailure(error); }
    return decision;
  });

  ctx.on("agent/turn-stopping", async (payload) => {
    try { app.onTurnStopping(payload?.agent, payload?.turn); }
    catch (error) { app.recordFailure(error); }
  });

  ctx.on("session/event", (session, event) => {
    try { app.onSessionEvent(session, event); } catch (error) { app.recordFailure(error); }
  });

  ctx.on("agent/disposed", async (payload) => {
    try { await app.onDisposed(payload?.agent); } catch (error) { app.recordFailure(error); }
  });

  if (typeof ctx.inject === "function") ctx.inject(["webServer"], (webCtx) => {
    const webServer = webCtx.webServer;
    if (!webServer || typeof webServer.register !== "function" || !app.config.runtimeInjection.enabled) return;
    const statusPath = app.config.runtimeInjection.statusPath;
    const togglePath = app.config.runtimeInjection.togglePath;
    webCtx.effect(() => {
      const disposeStatus = webServer.register({
        kind: "exact",
        path: statusPath,
        handler: (req, res) => {
          if (req.method !== "GET" && req.method !== "HEAD") return writeJson(res, 405, { error: "method_not_allowed" });
          if (!isLoopback(req) || !sameOrigin(req)) return writeJson(res, 403, { error: "local_only" });
          const url = new URL(req.url ?? "/", "http://" + (req.headers.host ?? "127.0.0.1"));
          const sessionId = url.searchParams.get("sessionId") ?? "";
          if (!sessionId) return writeJson(res, 400, { error: "sessionId_required" });
          return writeJson(res, 200, app.runtimeStatus(sessionId));
        }
      });
      const disposeToggle = webServer.register({
        kind: "exact",
        path: togglePath,
        handler: async (req, res) => {
          if (req.method !== "POST") return writeJson(res, 405, { error: "method_not_allowed" });
          if (!isLoopback(req) || !sameOrigin(req)) return writeJson(res, 403, { error: "local_only" });
          let body;
          try { body = await readJsonBody(req); }
          catch (error) { return writeJson(res, 400, { error: error.message }); }
          const sessionId = typeof body.sessionId === "string" ? body.sessionId : "";
          if (!sessionId) return writeJson(res, 400, { error: "sessionId_required" });
          if (typeof body.enabled !== "boolean") return writeJson(res, 400, { error: "enabled_must_be_boolean" });
          try {
            return writeJson(res, 200, app.setRuntimeInjection(sessionId, body.enabled, "ui"));
          } catch (error) {
            return writeJson(res, 409, { error: String(error?.message ?? error) });
          }
        }
      });
      return () => { disposeStatus(); disposeToggle(); };
    }, "dsh-memory-reflex.runtime-injection-control");
  }, "dsh-memory-reflex.runtime-injection-routes");

  ctx.effect(() => () => {
    try { app.recall.cancelAll(); } catch { /* ignore */ }
  }, "dsh-memory-reflex.dispose");
}
