import http from "node:http";
import fs from "node:fs";
import crypto from "node:crypto";
const PORT = 18921, OUT = process.env.P0_OUT || "D:/OpenVikingData/_work/p0-reflex-run";
const sha = (v) => crypto.createHash("sha256").update(v).digest("hex");
let seq = 0;
function plan(body) {
  const toolMessages = (body.messages || []).filter((m) => m.role === "tool");
  const text = JSON.stringify(body.messages || []);
  const pwsh = (body.tools || []).map((t) => t.function?.name).find((n) => n === "pwsh");
  if (toolMessages.length === 0 && pwsh) return { kind: "tool", name: pwsh, args: { description: "Reproduce COM6 burn lock", command: "Get-Content burn.log; throw 'COM6 is held by BurnTool.exe (PID 4242); burn retry blocked'" } };
  if (text.includes("burn_auto.py") || text.includes("setDataTerminalReady")) return { kind: "text", text: "根据记忆 F034，不应直接杀进程后重烧。已交付的 burn_auto.py 流程是：先清理残留 BurnTool 进程（残留实例占端口会让工具报 setDataTerminalReady: device not open），再启动 BurnTool，轮询端口独占，提示按调试器电源/复位键，记录 rc 与耗时，并抓串口确认标记。" };
  return { kind: "text", text: "无法从当前上下文确定 COM6 重试的历史结果。" };
}
const server = http.createServer((req, res) => {
  const parts = [];
  req.on("data", (d) => parts.push(d));
  req.on("end", () => {
    seq += 1;
    const raw = Buffer.concat(parts).toString("utf8");
    let body;
    try { body = JSON.parse(raw); } catch { res.writeHead(400); return res.end("{}"); }
    const at = new Date().toISOString();
    const file = at.replace(/[:.]/g, "-") + "-" + sha(raw).slice(0, 12) + ".json";
    fs.mkdirSync(OUT + "/capture", { recursive: true });
    fs.writeFileSync(OUT + "/capture/" + file, JSON.stringify({ at, index: seq, requestSha256: sha(raw), headers: Object.fromEntries(Object.entries(req.headers).filter(([k]) => !/authorization|api-key|cookie/i.test(k))), body }, null, 2));
    const action = plan(body);
    const chunk = (delta, finish = null) => "data: " + JSON.stringify({ id: "chatcmpl-p0", object: "chat.completion.chunk", created: Math.floor(Date.now()/1000), model: "mock-agent", choices: [{ index: 0, delta, finish_reason: finish }] }) + "\n\n";
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
    if (action.kind === "tool") {
      res.write(chunk({ role: "assistant", content: null, tool_calls: [{ index: 0, id: "call_p0_" + seq, type: "function", function: { name: action.name, arguments: JSON.stringify(action.args) } }] }));
      res.write(chunk({}, "tool_calls"));
    } else {
      res.write(chunk({ role: "assistant", content: action.text }));
      res.write(chunk({}, "stop"));
    }
    res.write("data: " + JSON.stringify({ id: "chatcmpl-p0", object: "chat.completion.chunk", choices: [], usage: { prompt_tokens: 100, completion_tokens: 10, total_tokens: 110 } }) + "\n\n");
    res.write("data: [DONE]\n\n");
    res.end();
  });
});
server.listen(PORT, "127.0.0.1", () => console.log("P0_MOCK", PORT));
