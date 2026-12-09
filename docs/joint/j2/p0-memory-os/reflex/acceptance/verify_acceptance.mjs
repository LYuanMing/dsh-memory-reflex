import fs from "node:fs";
import crypto from "node:crypto";
import path from "node:path";
const DIR = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));
const read = (name) => JSON.parse(fs.readFileSync(path.join(DIR, name), "utf8"));
const sha = (x) => crypto.createHash("sha256").update(x).digest("hex");
const on = read("ON_SUMMARY.json");
const off = read("OFF_SUMMARY.json");
const paired = read("PAIRED_AB_RESULT.json");
const onBodyRaw = fs.readFileSync(path.join(DIR, "ON_REQUEST_008_RAW.json"), "utf8");
const onBody = JSON.parse(onBodyRaw);
const offBodyRaw = fs.readFileSync(path.join(DIR, "OFF_REQUEST_012_RAW.json"), "utf8");
const offBody = JSON.parse(offBodyRaw);
const block = (onBody.body.messages || []).filter((m) => typeof m.content === "string" && m.content.includes("<memory-reflex"));
const offText = JSON.stringify(offBody.body.messages || []);
const checks = {
  onRequestHashMatches: sha(JSON.stringify(onBody.body)) === on.request8.bodySha256,
  onRawHashMatches: sha(onBodyRaw) === on.request8.rawSha256,
  offRequestHashMatches: sha(JSON.stringify(offBody.body)) === off.request.bodySha256,
  offRawHashMatches: sha(offBodyRaw) === off.request.rawSha256,
  onBlockCountOne: block.length === 1,
  onBlockHasPortHeld: block.length === 1 && block[0].content.includes("port_held('COM15')=True"),
  onBlockHasFactF006: block.length === 1 && block[0].content.includes("F006"),
  onBlockHasSource: block.length === 1 && block[0].content.includes("viking://user/admin/memories/topics/sparklink-eval/hi2821-burn-and-bench.md"),
  onAuditStage4: on.injectionAudit?.[0]?.stage === 4 && on.injectionAudit?.[0]?.stageName === "injected_into_request",
  onAnswerMentionsPortOccupied: /占用/.test(on.finalAnswer),
  offHasNoInjection: !offText.includes("<memory-reflex"),
  offAnswerLacksPortOccupied: !/占用/.test(off.finalAnswer),
  offAnswerMentionsAccessDenied: /access denied/i.test(off.finalAnswer),
  pairedInjectionChangesAnswer: paired.verdict?.injectionChangesAnswer === true,
  bothExitZero: on.exitCode === 0 && off.exitCode === 0,
  noCredentialLikeString: !/Bearer\s+[A-Za-z0-9._-]+|api_key\s*[:=]\s*["'][^"']+["']/i.test(onBodyRaw + offBodyRaw),
};
const failed = Object.entries(checks).filter(([, v]) => !v).map(([k]) => k);
const out = { checks, failed, verdict: failed.length ? "FAIL" : "PASS_WITH_CAVEAT", caveats: [
  "ON answer says port occupied first but also mentions permission; OFF says only access denied.",
  "Knowledge F006 is an existing production topic observation (unverified), not a newly captured note; Capture->Commit was proven separately in isolation, not for this same note.",
  "Local qwen3.5:4b model; no external model calls.",
  "One task pair; not a holdout or causal estimate."
] };
fs.writeFileSync(path.join(DIR, "VERIFICATION.json"), JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));
if (failed.length) process.exit(1);
