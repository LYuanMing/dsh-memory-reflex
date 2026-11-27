import { MemoryReflexApp } from "./core/runtime/app.mjs";

export const name = "dsh-memory-reflex";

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

  ctx.effect(() => () => {
    try { app.recall.cancelAll(); } catch { /* ignore */ }
  }, "dsh-memory-reflex.dispose");
}
