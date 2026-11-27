export const name = "reject-probe";

export function apply(ctx) {
  ctx.on("agent/pre-step", async () => ({ kind: "reject", reason: "probe-reject" }));
}
