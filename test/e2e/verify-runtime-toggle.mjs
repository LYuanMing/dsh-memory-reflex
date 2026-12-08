import fs from "node:fs";
import path from "node:path";

const ROOT = "D:/OpenVikingData/dsh-memory-reflex";
const EVIDENCE = path.resolve(process.argv[2] || (ROOT + "/docs/joint/j2/kuv-toggle/evidence"));
const read = (p) => JSON.parse(fs.readFileSync(path.join(EVIDENCE, p), "utf8"));
const result = (name) => read(name + "/RESULT.json");
const agentRequests = (row) => row.requests.filter((r) => r.agentRequest);
const checks = [];
function check(id, condition, detail) {
  checks.push({ id, pass: Boolean(condition), detail });
  if (!condition) throw new Error("FAILED " + id + ": " + JSON.stringify(detail));
}

const A = result("A");
check("A1_off_has_no_injection_message", agentRequests(A).every((r) => r.injectionBlocks === 0), agentRequests(A));
check("A2_off_records_runtime_off", A.audit.runtimeDecisions.length === 2 && A.audit.runtimeDecisions.every((r) => r.enabled === false && r.decision === "off"), A.audit.runtimeDecisions);
check("A3_off_suppresses_retrieval", A.audit.suppressed.length === 1 && A.audit.suppressed[0].why === "runtime_off", A.audit.suppressed);
check("A4_off_never_injected", A.audit.injected.length === 0, A.audit.injected);

const B = result("B");
const bAgent = agentRequests(B);
check("B1_first_request_has_no_memory", bAgent[0].injectionBlocks === 0, bAgent[0]);
check("B2_next_request_has_fact", bAgent[1].injectionBlocks === 1 && bAgent[1].injectionHasFact === true, bAgent[1]);
check("B3_stage4_recorded", B.audit.injected.length === 1 && B.audit.injected[0].stage === 4 && B.audit.injected[0].factIds.includes("FTOGGLE-001"), B.audit.injected);

const E = result("E");
check("E1_irrelevant_tool_no_need", E.audit.injected.length === 0 && agentRequests(E).every((r) => r.injectionBlocks === 0), agentRequests(E));
check("E2_no_need_admitted", !E.audit.kinds || !E.audit.kinds.need_admitted, E.audit.kinds);

const F = result("F");
const fAgent = agentRequests(F);
check("F1_only_one_injection_event", F.audit.injected.length === 1 && F.audit.injected[0].step === 2, F.audit.injected);
check("F2_repeat_does_not_add_second_block", fAgent[1].injectionBlocks === 1 && fAgent[2].injectionBlocks === 1, fAgent);
check("F3_repeat_never_duplicates_fact", fAgent.every((r) => r.factMentions <= 1), fAgent.map((r) => ({ index: r.index, factMentions: r.factMentions })));

const C = read("C/REQUESTS.json");
const cStatusOn = read("C/STATUS_ON_STAGE4.json");
const cStatusOff = read("C/STATUS_AFTER_OFF.json");
const cAudit = read("C/AUDIT.json");
const cAgent = C.filter((r) => r.agentRequest);
check("C1_on_injects_before_switch", cAgent[1].injectionBlocks === 1 && cAgent[1].factMentions === 1, cAgent);
check("C2_on_stage4_status", cStatusOn.stage === 4 && cStatusOn.latest.injectedFactIds.includes("FTOGGLE-001") && cStatusOn.enabled === true, cStatusOn);
check("C3_off_status", cStatusOff.enabled === false && cStatusOff.canInject === false && cStatusOff.effective === "disabled", cStatusOff);
check("C4_off_stops_new_injection", cAgent[2].injectionBlocks === 1 && cAgent[2].factMentions === 1, cAgent[2]);
check("C5_off_decision_and_suppression", cAudit.some((r) => r.kind === "runtime_injection_decision" && r.step === 3 && r.enabled === false), cAudit);
check("C6_no_second_injection_event", cAudit.filter((r) => r.kind === "runtime_injection_injected").length === 1, cAudit);

const D = read("D/REQUESTS.json");
const dStatusOn = read("D/STATUS_AFTER_ON.json");
const dAudit = read("D/AUDIT.json");
const dAgent = D.filter((r) => r.agentRequest);
check("D1_off_first_two_steps", dAudit.filter((r) => r.kind === "runtime_injection_decision" && r.enabled === false).length === 2, dAudit);
check("D2_off_request_has_no_memory", dAgent[1].injectionBlocks === 0, dAgent[1]);
check("D3_on_before_next_tool_injects", dAgent[2].injectionBlocks === 1 && dAgent[2].factMentions === 1, dAgent[2]);
check("D4_on_stage4_status", dStatusOn.enabled === true && dStatusOn.stage === 4 && dStatusOn.latest.injectedFactIds.includes("FTOGGLE-001"), dStatusOn);
check("D5_injection_event_step3", dAudit.some((r) => r.kind === "runtime_injection_injected" && r.step === 3 && r.stage === 4), dAudit);

const bFull = read("B/REQUEST_3_FULL_BODY.json");
const bSerialized = JSON.stringify(bFull.body.messages);
check("G1_serialized_provider_request_has_memory_block", bFull.body.messages.some((m) => typeof m.content === "string" && m.content.includes("<memory-reflex")) && bSerialized.includes("FTOGGLE-001"), { sha256: bFull.requestSha256 });
const bResultRequest = agentRequests(B)[1];
check("G2_request_sha_matches_capture", bFull.requestSha256 === bResultRequest.sha256, { capture: bFull.requestSha256, result: bResultRequest.sha256 });
check("G3_request_is_real_agent_request", Array.isArray(bFull.body.tools) && bFull.body.tools.length > 0, { tools: bFull.body.tools?.length });

const out = { generatedAt: new Date().toISOString(), evidenceRoot: EVIDENCE, passed: checks.length, failed: 0, checks };
fs.writeFileSync(path.join(EVIDENCE, "VERIFICATION.json"), JSON.stringify(out, null, 2));
console.log(JSON.stringify({ passed: checks.length, failed: 0, ids: checks.map((c) => c.id) }, null, 2));
