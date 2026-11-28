import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
const root = resolve(import.meta.dirname, "..");
const rows = JSON.parse(readFileSync(join(root, "eval", "results", "step-inventory.json"), "utf8"));
const no = rows.filter((r) => r.admitted === 0);
const A = no.filter((r) => r.stimuli.some((s) => s.type === "user-message") && r.rejections.length === 0);
const B = no.filter((r) => r.stimuli.some((s) => s.type === "tool-result" && s.isError));
const C = no.filter((r) => r.stimuli.some((s) => s.type === "tool-start" && s.r5WouldFire) && !r.stimuli.some((s) => s.type === "user-message"));
const D = no.filter((r) => !A.includes(r) && !B.includes(r) && !C.includes(r) && r.stimuli.some((s) => s.type === "tool-result" && !s.isError));
function pick(pool, n) {
  const out = [];
  const stride = Math.max(1, Math.floor(pool.length / n));
  for (let i = 0; i < pool.length && out.length < n; i += stride) out.push(pool[i]);
  return out;
}
const samples = [
  ...pick(A, 12).map((r) => ({ ...r, group: "A_user_no_rule" })),
  ...pick(B, 8).map((r) => ({ ...r, group: "B_error_suppressed" })),
  ...pick(C, 12).map((r) => ({ ...r, group: "C_toolstart_r5_dead" })),
  ...pick(D, 8).map((r) => ({ ...r, group: "D_success_control" }))
];
const jsonPath = join(root, "eval", "review", "no-need-step-samples.json");
writeFileSync(jsonPath, JSON.stringify(samples, null, 2), "utf8");
const lines = ["# No-need step samples", "", "Generated: " + new Date().toISOString(), "Steps: " + samples.length, ""];
for (const [i, s] of samples.entries()) {
  lines.push("## N" + String(i + 1).padStart(2, "0") + " — " + s.group + " · " + s.project + " · " + s.session.slice(0, 18) + " step " + s.step, "");
  lines.push("- rejections: " + (s.rejections.map((r) => r.reason + "/" + r.rule).join(", ") || "none"));
  for (const st of s.stimuli.slice(0, 4)) {
    if (st.type === "user-message") lines.push("- user (" + st.class + ", " + st.chars + " chars): " + st.text.replace(/\n/g, " "));
    else if (st.type === "tool-start") lines.push("- tool-start " + st.tool + " newEntities=" + JSON.stringify(st.newEntities) + ": " + st.text.replace(/\n/g, " "));
    else lines.push("- tool-result error=" + st.isError + " " + st.chars + " chars: " + st.text.replace(/\n/g, " "));
  }
  lines.push("");
}
const mdPath = join(root, "docs", "evidence", "no-need-step-samples.md");
writeFileSync(mdPath, lines.join("\n"), "utf8");
console.log(JSON.stringify({ jsonPath, mdPath, groups: samples.reduce((a, s) => { a[s.group] = (a[s.group] || 0) + 1; return a; }, {}) }, null, 2));
