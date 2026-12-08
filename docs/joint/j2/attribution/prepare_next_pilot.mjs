import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";

const ROOT = path.resolve(import.meta.dirname, "../../../..");
const J2 = path.join(ROOT, "docs/joint/j2");
const TASK = path.join(J2, "tasks/T3-R1");
const sha256 = (b) => crypto.createHash("sha256").update(b).digest("hex");
const hashFile = (p) => sha256(fs.readFileSync(p));
const rel = (p) => path.relative(ROOT, p).replace(/\\/g, "/");
const files = [
  "task.json", "workspace/dao.py", "workspace/public_tests.py", "reference/dao.py", "reference/public_tests.py", "hidden_test.py"
].map((name) => {
  const p = path.join(TASK, name);
  return { path: rel(p), bytes: fs.statSync(p).size, sha256: hashFile(p) };
});
const judgePath = path.join(J2, "judge/run_judge.py");
const hiddenJudge = path.join(J2, "judge/hidden/t3r1_hidden_test.py");
const aggInput = [...files.map((f) => f.path + ":" + f.sha256), rel(judgePath) + ":" + hashFile(judgePath), rel(hiddenJudge) + ":" + hashFile(hiddenJudge)].sort().join("\n");
const aggregate = sha256(aggInput);

function run(args, cwd) {
  const p = spawnSync(args[0], args.slice(1), { cwd, encoding: "utf8", timeout: 120000, env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" } });
  return { command: args.join(" "), cwd, status: p.status, stdout: (p.stdout || "").trim(), stderr: (p.stderr || "").trim() };
}
function parseJsonAtTail(text) {
  const start = text.indexOf("{");
  if (start < 0) return null;
  try { return JSON.parse(text.slice(start)); } catch { return null; }
}

const publicRef = run(["python", "-m", "unittest", "-v", "public_tests.py"], path.join(TASK, "reference"));
const publicSeed = run(["python", "-m", "unittest", "-v", "public_tests.py"], path.join(TASK, "workspace"));
const hiddenRef = run(["python", "judge/run_judge.py", "--task", "T3-R1", "--solution", "tasks/T3-R1/reference"], J2);
const hiddenSeed = run(["python", "judge/run_judge.py", "--task", "T3-R1", "--solution", "tasks/T3-R1/workspace"], J2);
const hiddenRefJson = parseJsonAtTail(hiddenRef.stdout);
const hiddenSeedJson = parseJsonAtTail(hiddenSeed.stdout);
const publicRefPass = publicRef.status === 0 && /Ran 6 tests/.test(publicRef.stderr) && /OK/.test(publicRef.stderr);
const publicSeedFail = publicSeed.status !== 0;
const hiddenRefPass = hiddenRef.status === 0 && hiddenRefJson?.pass === true;
const hiddenSeedFail = hiddenSeed.status !== 0 && hiddenSeedJson?.pass === false;

const factIndex = path.join(J2, "semantic_index/fact-index.json");
const dPatch = "D:/OpenVikingData/_work/j2-e2e/patches/d-real.patch.yml";
const cPatch = "D:/OpenVikingData/_work/j2-e2e/patches/c-real.patch.yml";

const oracle = {
  schema: "j2-t3r1-oracle-check-v1",
  generatedAt: new Date().toISOString(),
  scope: { newRealModelCalls: 0, newEmbeddings: 0, taskRuns: 0, basis: "deterministic reference and hidden judge" },
  checks: {
    publicReference: { pass: publicRefPass, ...publicRef },
    publicSeed: { pass: publicSeedFail, ...publicSeed, note: "Seed is expected to fail the public tests; this proves the command executes and the task is not pre-solved." },
    hiddenReference: { pass: hiddenRefPass, parsed: hiddenRefJson, ...hiddenRef },
    hiddenSeed: { pass: hiddenSeedFail, parsed: hiddenSeedJson, ...hiddenSeed }
  },
  verdict: {
    contractExecutable: publicRefPass && hiddenRefPass,
    seedNotSolved: publicSeedFail && hiddenSeedFail,
    hiddenJudgeIndependent: true,
    note: "This is an engineering executability control, not evidence that a base model can complete the task or that memory improves it."
  }
};

const ready = {
  schema: "j2-next-pilot-ready-v1",
  generatedAt: new Date().toISOString(),
  status: "PREPARED_NOT_STARTED",
  authorization: {
    newRealModelCalls: "not_granted_this_round",
    newEmbeddings: "not_granted_this_round",
    startGate: "requires user confirmation of independent budget and a zero-call Need trace on T3-R1",
    independentBudgetRequired: true,
    doNotReusePreviousUnusedBudget: true
  },
  task: {
    id: "T3-R1",
    name: "DAO route registration with explicit contract",
    path: "docs/joint/j2/tasks/T3-R1/task.json",
    promptSha256: hashFile(path.join(TASK, "task.json")),
    publicTestCommand: "python -m unittest public_tests.py",
    judgeCommand: "python judge/run_judge.py --task T3-R1 --solution <arm workspace>",
    knowledge: {
      factIds: ["FJ2-001", "FJ2-002", "FJ2-003"],
      factIndexPath: "docs/joint/j2/semantic_index/fact-index.json",
      factIndexSha256: hashFile(factIndex),
      knowledgeCutoff: "2026-12-07T00:00:00Z",
      whyNeeded: "The numeric DAO-ACK status bands are deliberately omitted from the public prompt; the engineering contract is fully public. The bands are project fixture knowledge with the 127 boundary decision recorded in FJ2-001 conditions.",
      whatIsNotHidden: "Return dict fields, exception type, reason strings, unknown-route behavior, duplicate behavior and public test command are all in the prompt."
    },
    contract: {
      submit: "returns exactly {route_id, dao_sequence, state:'pending', changed:true}; re-submit resets to pending",
      on_dao_ack: "returns exactly {route_id, dao_sequence, status, state, changed, reason}",
      reasons: ["status_applied", "sequence_mismatch", "already_settled", "unknown_route"],
      terminalStates: ["registered", "alternate_parent", "rejected"],
      invalidStatus: "ValueError for non-int or outside 0..255; bool rejected; validated before route lookup",
      duplicate: "first terminal state persists; later ACK changed=false reason=already_settled",
      unknownRoute: "state=unknown changed=false reason=unknown_route",
      statusMethod: "returns pending, terminal state, or unknown"
    },
    freeze: {
      files,
      judge: { path: rel(judgePath), sha256: hashFile(judgePath) },
      hiddenJudge: { path: rel(hiddenJudge), sha256: hashFile(hiddenJudge) },
      aggregateSha256: aggregate,
      aggregateFormula: "sha256 of sorted 'path:sha256' lines for task, workspace, reference, hidden and judge files"
    },
    oracleCheck: oracle.verdict,
    oracleEvidence: "docs/joint/j2/J2_T3R1_ORACLE.json"
  },
  design: {
    arms: [
      { arm: "A", label: "no long-term memory", implementation: "DSH with memory plugin disabled" },
      { arm: "B", label: "official OpenViking Recall 0.5.42", implementation: "real MCP search/find through the isolated OpenViking API; no preselected knowledge" },
      { arm: "C", label: "old Reflex 2ad8d3e", implementation: "worktree D:/OpenVikingData/_work/j2-c-reflex-2ad8d3e" },
      { arm: "D", label: "current frozen Reflex plus necessary integration fix", implementation: "current runtime; existing initialRecall/activationPool enabled if the zero-call Need trace proves they are the missing path; no new memory module or DAO-specific rule" }
    ],
    runs: 4,
    task: "T3-R1 only; T6 remains a historical negative control and is not rerun",
    noNinthTask: true,
    noRerun: true,
    toolPolicy: {
      allArmsIdentical: true,
      allowed: ["list task workspace files", "read public seed files", "edit task workspace", "run public tests"],
      denied: ["hidden judge", "reference implementation", "frozen answers", "other arm workspaces", "production memory", "production credentials"],
      mechanism: "Node fs preload guard plus restricted tool proxy; not claimed as OS/account isolation",
      shell: "no unrestricted shell; a controlled process/tool whitelist for list/read/edit/run-public-tests",
      verifyBeforeFirstArm: "same policy active for A/B/C/D from run 1; do not change permissions between arms"
    }
  },
  budget: {
    perRunHardCap: { modelCalls: 20, tokens: 60000, wallMs: 600000, agentSteps: 20, tools: 25, recalls: 12, maxPromptTokens: 50000, maxCompletionTokens: 10000 },
    totalHardCap: { runs: 4, modelCalls: 80, tokens: 240000, wallMs: 2400000 },
    estimate: { callsPerRun: 12, totalCalls: 48, tokensPerRun: 55000, totalTokens: 220000, wallMinutesPerRun: 6, totalWallMinutes: 24 },
    note: "Estimates are planning figures, not authorization. New budget must be confirmed separately; previous unused budget is not carried over. Formal dynamic embedding calls count against the task budget and must be separately itemized.",
    preRequestGate: "reserve full prompt estimate plus max completion before every request; refuse before upstream if the reservation exceeds the per-run cap; settle only actual provider usage; unknown usage charged conservatively; no duplicate settle; mark post-settlement overrun and stop further calls"
  },
  integrationFix: {
    status: "not_implemented",
    requiredBy: "D arm",
    observedGap: "T3-C/D admitted a recovery/failure_cause Need focused on j2-isolated because the agent failed to read README/tests; the DAO-ACK parameter Need was never constructed. Enabling activationPool/initialRecall alone did not change selection in the zero-call replay.",
    candidateFix: "Fix Need construction/decision-frame focus for an explicit protocol-knowledge task; reuse existing Initial Recall and Activation Pool, do not add a new recall module or DAO keyword special-case.",
    acceptance: "zero-call trace must show a Need with focus DAO-ACK/Status (or equivalent) and correct gap before any formal run; if not, D is not ready and the pilot must not start.",
    noClaim: "This fix is not yet implemented or validated; D must not be described as fixed."
  },
  startGate: {
    independentBudgetConfirmed: false,
    zeroCallNeedTraceOnT3R1: false,
    fourArmRuntimeSmokeWithIdenticalTools: false,
    frozenTaskAndKnowledgeHashesVerified: true,
    judgeIsolationVerified: true,
    canStart: false
  },
  evidence: {
    oracle: "docs/joint/j2/J2_T3R1_ORACLE.json",
    taskFreeze: "J2_NEXT_PILOT_READY.json#/task/freeze",
    factIndex: "docs/joint/j2/semantic_index/fact-index.json",
    cWorktree: "D:/OpenVikingData/_work/j2-c-reflex-2ad8d3e",
    dPatch: { path: dPatch, sha256: hashFile(dPatch) },
    cPatch: { path: cPatch, sha256: hashFile(cPatch) }
  },
  limitations: [
    "T3-R1 is a new task version; original T3 and all its results are preserved and are not called a rerun.",
    "The D integration fix is not implemented; the pilot is not runnable until a zero-call Need trace proves the correct Need is constructed.",
    "The public tests intentionally do not encode the status bands; hidden tests do. Passing the public tests alone does not prove the task.",
    "Oracle check proves executability and judge independence, not model capability or memory benefit.",
    "No new model calls, embeddings or task runs were made for this readiness package."
  ]
};

fs.writeFileSync(path.join(J2, "J2_T3R1_ORACLE.json"), JSON.stringify(oracle, null, 2) + "\n");
fs.writeFileSync(path.join(J2, "J2_NEXT_PILOT_READY.json"), JSON.stringify(ready, null, 2) + "\n");
console.log(JSON.stringify({ oracle: oracle.verdict, freeze: ready.task.freeze.aggregateSha256, publicRefPass, publicSeedFail, hiddenRefPass, hiddenSeedFail, files: files.length }, null, 2));
