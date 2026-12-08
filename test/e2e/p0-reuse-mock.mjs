import http from "node:http";
import fs from "node:fs";
import crypto from "node:crypto";
const PORT = 18921, OUT = process.env.P0_OUT || "D:/OpenVikingData/_work/p0-reflex-reuse";
const sha = (v) => crypto.createHash("sha256").update(v).digest("hex");
let seq = 0;
function plan(body) {
  const toolMessages = (body.messages || []).filter((m) => m.role === "tool");
  const text = JSON.stringify(body.messages || []);
  const pwsh = (body.tools || []).map((t) => t.function?.name).find((n) => n === "pwsh");
  if (toolMessages.length === 0 && pwsh) return { kind: "tool", name: pwsh, args: { description: "Try to read the missing project source", command: "Get-Content scheduler.mjs; throw 'scheduler.mjs not in workspace'" } };
  if (text.includes("taskConcurrencyGlobal")) return { kind: "text", text: "RecallScheduler uses a global Semaphore; the config key is config.budgets.taskConcurrencyGlobal." };
  return { kind: "text", text: "The workspace does not contain the scheduler source, and no project memory answered the question." };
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
