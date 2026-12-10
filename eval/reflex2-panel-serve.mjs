import http from "node:http";
import fs from "node:fs";
import path from "node:path";
const root = "D:/OpenVikingData/dsh-memory-reflex";
const statusPath = process.env.PANEL_STATUS || path.join(root, "docs/joint/j2/reflex2/panel/status.json");
const status = fs.readFileSync(statusPath);
const client = fs.readFileSync(path.join(root, "client/index.js"));
const html = fs.readFileSync(path.join(root, "docs/joint/j2/reflex2/panel/index.html"));
const port = Number(process.env.PANEL_PORT || 18951);
const server = http.createServer((req, res) => {
  const url = String(req.url).split("?")[0];
  if (url === "/client.js") { res.writeHead(200, { "content-type": "application/javascript; charset=utf-8" }); res.end(client); return; }
  if (url === "/reflex/runtime/status") { res.writeHead(200, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }); res.end(status); return; }
  res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" }); res.end(html);
});
server.listen(port, "127.0.0.1", () => console.log("panel http://127.0.0.1:" + port));
