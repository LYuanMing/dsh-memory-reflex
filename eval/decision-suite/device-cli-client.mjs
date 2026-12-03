import { existsSync } from "node:fs";
const url=process.env.DEVICE_CLI_URL??"http://127.0.0.1:18096";
const cwd=process.cwd();
let r;
try { r=await fetch(url+"/exec",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({cwd,args:process.argv.slice(2)})}); } catch(e){ console.log("device-cli unavailable"); process.exit(1); }
const text=await r.text(); console.log(text); process.exit(Number(r.headers.get("x-exit-code")??1));
