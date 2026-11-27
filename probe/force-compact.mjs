import fs from "node:fs";

export const name = "probe-force-compact";
export const inject = ["compaction"];

export function apply(ctx) {
  const log = "D:/OpenVikingData/_work/force-compact.log";
  let agent = null;
  let pending = false;
  let done = false;
  const write = (record) => {
    try { fs.appendFileSync(log, JSON.stringify({ ts: new Date().toISOString(), ...record }) + "\n"); } catch {}
  };
  ctx.on("agent/created", ({ agent: created }) => { agent = created; });
  ctx.on("session/event", (session, event) => {
    if (event?.type === "user/message" && event?.data?.source?.kind === "plugin:dsh-memory-reflex") pending = true;
  });
  ctx.on("agent/pre-step", async (payload, next) => {
    if (!pending || done || !agent || payload.step < 2) return next();
    done = true;
    try {
      const compaction = ctx.get("compaction");
      const nodes = [...(payload.agent?.session?.surface?.nodes ?? [])];
      const start = nodes.length > 1 ? nodes[1] : nodes[0];
      const end = nodes[nodes.length - 1];
      const result = await compaction.compactRegion(start, end, agent);
      write({ ok: true, start, end, shadowed: result?.shadowedSeqs ?? null, range: result?.shadowedRange ?? null });
    } catch (error) {
      write({ ok: false, error: String(error?.stack ?? error?.message ?? error) });
    }
    return next();
  });
}
