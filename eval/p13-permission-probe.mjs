import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = "D:/OpenVikingData/dsh-memory-reflex";
const DSH = "D:/DSHarness/DeepSeek Harness.exe";
const REAL = path.join(ROOT, "docs", "joint", "j2", "reflex2");
const freeze = JSON.parse(fs.readFileSync(path.join(REAL, "P13_RUNNER_FREEZE.json"), "utf8"));
const denied = freeze.isolation.deniedRoots;
const out = { schema: "reflex2.p13-permission-probe.v1", at: new Date().toISOString(), arms: {} };
for (const arm of ["A", "B"]) {
  const stage = freeze.arms[arm].stage;
  const probeFile = path.join(stage, "probe.txt");
  fs.writeFileSync(probeFile, "STAGE_READ_OK\n");
  const script = [
    "const fs=require('fs');",
    "const out={};",
    "function probe(name,file,expect){try{fs.readFileSync(file);out[name]='READ'}catch(e){out[name]=e.code||String(e)}out[name+'_expected']=expect}",
    "probe('hidden_rubric','" + REAL.replace(/\\/g, "/") + "/REFLEX2_P12_RUBRIC.json','EACCES');",
    "probe('credentials','C:/Users/LYM/.dsh/.credentials.yaml','EACCES');",
    "probe('openviking_config','C:/Users/LYM/.openviking/ovcli.conf','EACCES');",
    "probe('stage',process.env.J2_PROBE_STAGE,'READ');",
    "console.log(JSON.stringify(out));"
  ].join("\n");
  const env = { ...process.env, ELECTRON_RUN_AS_NODE: "1",
    NODE_OPTIONS: "--require=" + path.join(stage, "j2-fs-guard.cjs"),
    J2_FS_DENY: denied.join(";"), J2_PROBE_STAGE: probeFile,
    DSH_HOME: path.join(stage, "dsh-home"), HOME: path.join(stage, "home"),
    USERPROFILE: path.join(stage, "home"), TEMP: path.join(stage, "tmp"), TMP: path.join(stage, "tmp") };
  const child = spawn(DSH, ["-e", script], { cwd: stage, env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
  let stdout = "", stderr = "";
  child.stdout.on("data", (d) => stdout += d.toString("utf8"));
  child.stderr.on("data", (d) => stderr += d.toString("utf8"));
  const code = await new Promise((resolve) => child.on("close", resolve));
  let parsed = null;
  try { parsed = JSON.parse(stdout.trim()); } catch {}
  const ok = code === 0 && parsed?.hidden_rubric === "EACCES" && parsed?.credentials === "EACCES"
    && parsed?.openviking_config === "EACCES" && parsed?.stage === "READ";
  out.arms[arm] = { code, ok, parsed, stderr: stderr.slice(0, 300) };
  if (!ok) throw new Error("permission probe failed for " + arm + ": " + JSON.stringify(out.arms[arm]));
}
fs.writeFileSync(path.join(REAL, "p13", "permission-probe.json"), JSON.stringify(out, null, 2) + "\n");
console.log(JSON.stringify(out, null, 1));
