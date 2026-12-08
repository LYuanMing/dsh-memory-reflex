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

export function apply(ctx, config = {}) {
  const app = new MemoryReflexApp(ctx, config);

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
