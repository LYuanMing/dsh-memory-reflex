import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import { J2Budget } from "../docs/joint/j2/j2-budget.mjs";
const HERE=path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/,"$1"));
const REFLEX=path.resolve(HERE,"..");
const PROXY=path.join(REFLEX,"docs","joint","j2","j2-completion-proxy.mjs");
const DSH_BIN="D:/DSHarness/resources/app.asar/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js";
const DSH_EXE="D:/DSHarness/DeepSeek Harness.exe";
const arg=(n,d=null)=>{const i=process.argv.indexOf(n);return i>=0?process.argv[i+1]:d};
const base=arg("--base");const session=arg("--session");if(!base||!session)throw new Error("usage --base --session");
const stage=path.join(base,"stage"),workspace=path.join(base,"workspace"),runDir=path.join(base,"run");
const patch=path.join(stage,"patches","fantas-b-b.patch.yml");
const canonical="D:/OpenVikingData/_work/fantas-long/runs/fantas-b-b-1796982806026-0c027876";
const runId="fantas-resume-"+Date.now()+"-"+crypto.randomBytes(3).toString("hex");
const ledgerPath=path.join("D:/OpenVikingData/_work/fantas-long","ledger-"+runId+".json");
const POLICY={maxRuns:2,maxCalls:600,maxTokens:5000000,maxWallClockMs:7200000,perRunMaxCalls:300,perRunMaxModelRequests:300,perRunMaxTokens:4000000,perRunMaxWallClockMs:5400000,perRunMaxToolCalls:300,perRunMaxMemoryRetrievals:60,perRunMaxPromptTokens:3000000,perRunMaxCompletionTokens:200000,maxConcurrentCalls:1};
new J2Budget(ledgerPath,{policy:POLICY,ledger:{schemaVersion:2,kind:"j2-call-budget-ledger",policy:{...POLICY},createdAt:new Date().toISOString(),updatedAt:new Date().toISOString(),runs:[],calls:[],cacheHits:[]}}).save();
const ledger=J2Budget.load(ledgerPath);ledger.startRun(runId);
const prompts=[
"请用不超过1200字直接给出 B1 最终答案：只列主要瓶颈，区分已观察现象与推测原因，引用文件/F-ID；不要重新做调查。",
"再补充一点：上述瓶颈中，哪些是已观察现象，哪些只是推测原因？请只补充这一点，不要重做整个分析。",
"在 B1 的基础上，分析 FaNTaS 子网合并期间资源预留、授权生效、活性窗口与回收机制之间的一致性问题。重点保留历史设计决策的来源与适用条件。",
"继续在 B2 的基础上，设计一种能够反映主网和子网不同时间基准、时隙占用及合并过程的仿真可视化方案。"
];
const denied=["D:/OpenVikingData","C:/Users/LYM/.dsh","C:/Users/LYM/.ssh","C:/Users/LYM/.aws","C:/Users/LYM/.openviking"];
const env={...process.env,ELECTRON_RUN_AS_NODE:"1",NODE_OPTIONS:"--require="+path.join(stage,"j2-fs-guard.cjs").replaceAll("\\","/"),J2_FS_DENY:denied.join(";"),DSH_HOME:path.join(stage,"dsh-home"),HOME:path.join(stage,"home"),USERPROFILE:path.join(stage,"home"),TEMP:path.join(stage,"tmp"),TMP:path.join(stage,"tmp"),J2_PROXY_KEY:"j2-local"};
for(const k of ["OPENVIKING_API_KEY","OPENVIKING_AUTO_RECALL","OPENVIKING_BASE_URL","DEEPSEEK_API_KEY","OPENAI_API_KEY","ANTHROPIC_API_KEY"])delete env[k];
const capDir=path.join(runDir,"resume-captures");fs.mkdirSync(capDir,{recursive:true});
const proxyLog=fs.openSync(path.join(runDir,"resume-proxy.log"),"a");
const proxy=spawn(process.execPath,[PROXY],{cwd:path.dirname(PROXY),env:{...process.env,J2_TASK_LEDGER:ledgerPath,J2_RUN_ID:runId,J2_CALL_LOG:path.join(runDir,"resume-calls.jsonl"),J2_CAPTURE_DIR:capDir,J2_PROXY_PORT:"1973",J2_MAX_OUTPUT:"16384",J2_REQUEST_TIMEOUT_MS:"180000"},stdio:["ignore",proxyLog,proxyLog],windowsHide:true});
const health=()=>new Promise(r=>{const q=http.get("http://127.0.0.1:1973/health",res=>{res.resume();r(true)});q.on("error",()=>r(false));q.setTimeout(500,()=>{q.destroy();r(false)})});
for(let i=0;i<100;i++){if(await health())break;await new Promise(r=>setTimeout(r,200));}
const turns=[];
for(let i=0;i<prompts.length;i++){
 const t=await new Promise(resolve=>{
  const args=[DSH_BIN,"--profile","headless","--patch",patch,"--permission-mode","workspace-write","--approval-policy","never","--json","--session-id",session,prompts[i]];
  const child=spawn(DSH_EXE,args,{cwd:workspace,env,stdio:["ignore","pipe","pipe"],windowsHide:true});
  let out="",err="";child.stdout.on("data",d=>out+=d);child.stderr.on("data",d=>err+=d);
  const timer=setTimeout(()=>{try{spawn("taskkill",["/PID",String(child.pid),"/T","/F"],{windowsHide:true})}catch{}},3600000);
  child.on("close",(code,signal)=>{clearTimeout(timer);const events=out.split(/\r?\n/).filter(Boolean).map(l=>{try{return JSON.parse(l)}catch{return null}}).filter(Boolean);const final=events.filter(e=>e.type==="final").at(-1)??null;const text=String(final?.text??events.filter(e=>e.type==="text").map(e=>String(e.text??"")).join("\n\n"));resolve({index:i+1,code,signal,text,sessionId:final?.sessionId??null,finalReason:final?.reason??null,stderr:err.slice(-4000)})});
 });
 turns.push(t);fs.writeFileSync(path.join(runDir,"resume-turn-"+t.index+".answer.md"),t.text+"\n");
 if(t.code!==0||!t.text.trim())break;
}
try{proxy.kill()}catch{}
await new Promise(r=>setTimeout(r,500));try{ledger.endRun(runId,"completed")}catch{}
fs.writeFileSync(path.join(canonical,"resume-answers.md"),turns.map(t=>"## Resume Turn "+t.index+"\n\n"+t.text.trim()).join("\n\n")+"\n");
fs.writeFileSync(path.join(canonical,"resume-result.json"),JSON.stringify({session,runId,turns:turns.map(t=>({index:t.index,code:t.code,chars:t.text.length,sessionId:t.sessionId,finalReason:t.finalReason,answerFile:"resume-turn-"+t.index+".answer.md"})),ledger:ledgerPath},null,2)+"\n");
console.log(JSON.stringify({turns:turns.map(t=>({index:t.index,code:t.code,chars:t.text.length,sessionId:t.sessionId,finalReason:t.finalReason})),ledger:ledgerPath},null,2));
