import fs from "node:fs";
import path from "node:path";

const base = process.env.P0_BRIDGE_BASE || "http://127.0.0.1:1971";
const key = process.env.P0BRIDGE_API_KEY;
if (!key) throw new Error("P0BRIDGE_API_KEY is required");
const here = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));
const uri = "viking://user/p0bridge/memories/topics/p0bridge-r4711a/r4711a-one-admission.md";
const content = fs.readFileSync(path.join(here, "BRIDGED_TOPIC.md"), "utf8");
const headers = { "Content-Type": "application/json", Authorization: "Bearer " + key };

if (process.argv.includes("--search")) {
  const query = "R4711A one RX admission frames bytes second admission trials";
  const res = await fetch(base + "/api/v1/search/find", { method: "POST", headers, body: JSON.stringify({ query, target_uri: "viking://user/p0bridge/memories/", limit: 5 }) });
  const json = await res.json();
  console.log(JSON.stringify({ status: res.status, hit: json.result?.memories?.find((m) => m.uri.includes("r4711a-one-admission")) ?? null }, null, 2));
} else {
  const body = { uri, content, mode: "create", wait: true, edit_source: "manual", processing_mode: "semantic_and_vectors" };
  const res = await fetch(base + "/api/v1/content/write", { method: "POST", headers, body: JSON.stringify(body) });
  const json = await res.json();
  console.log(JSON.stringify({ status: res.status, uri: json.result?.uri ?? null, bodySha256: json.result?.body_sha256 ?? null, bytes: json.result?.written_bytes ?? null }, null, 2));
}
