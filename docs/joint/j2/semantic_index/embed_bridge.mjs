import http from "node:http";
import fs from "node:fs";
import crypto from "node:crypto";
const ROOT = "D:/OpenVikingData/dsh-memory-reflex/docs/joint/j2/semantic_index";
const V = JSON.parse(fs.readFileSync(ROOT + "/vectors.json", "utf8"));
const MAP = new Map(V.vectors.map((v) => [v.text, v.vector]));
const LEDGER = ROOT + "/runtime_embedding_ledger.jsonl";
const sha = (x) => crypto.createHash("sha256").update(x).digest("hex");
const RUN = process.env.J2_EMBED_RUN_ID || "setup";
const UPSTREAM = "http://127.0.0.1:11434";
const leaks = [];
function send(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { "content-type": "application/json", "content-length": Buffer.byteLength(body) });
  res.end(body);
}
async function embed(text) {
  const hit = MAP.get(text);
  if (hit) {
    fs.appendFileSync(LEDGER, JSON.stringify({ at: new Date().toISOString(), run: RUN, source: "precomputed_5_call_setup", textSha256: sha(text), dimension: hit.length, vectorSha256: sha(JSON.stringify(hit)) }) + "\n");
    return hit;
  }
  if (process.env.J2_STRICT_SETUP === "1") {
    fs.appendFileSync(ROOT + "/embed_miss.jsonl", JSON.stringify({ at: new Date().toISOString(), run: RUN, text }) + "\n");
    throw new Error("strict_setup_embedding_miss");
  }
  const started = Date.now();
  const body = JSON.stringify({ model: "bge-m3:latest", input: [text], truncate: true });
  const res = await fetch(UPSTREAM + "/api/embed", { method: "POST", headers: { "content-type": "application/json" }, body });
  const raw = await res.text();
  if (!res.ok) throw new Error("upstream embed " + res.status + ": " + raw.slice(0, 200));
  const payload = JSON.parse(raw);
  const vec = payload.embeddings?.[0] ?? payload.embedding;
  if (!Array.isArray(vec) || !vec.length) throw new Error("empty upstream embedding");
  fs.appendFileSync(LEDGER, JSON.stringify({ at: new Date().toISOString(), run: RUN, source: "runtime_ollama", textSha256: sha(text), dimension: vec.length, vectorSha256: sha(JSON.stringify(vec)), latencyMs: Date.now() - started, promptEvalCount: payload.prompt_eval_count ?? null }) + "\n");
  return vec;
}
const server = http.createServer((req, res) => {
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", async () => {
    try {
      if (req.method === "GET" && req.url === "/health") return send(res, 200, { ok: true, run: RUN, cached: MAP.size });
      if (req.method !== "POST") return send(res, 404, { error: "not_found" });
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
      const input = body.input ?? body.prompt ?? body.texts;
      const list = Array.isArray(input) ? input : [input];
      if (!list.length || list.some((x) => typeof x !== "string")) return send(res, 400, { error: "bad_input" });
      const vectors = [];
      for (const text of list) vectors.push(await embed(text));
      if (req.url.includes("/api/embed")) return send(res, 200, { embeddings: vectors, model: "bge-m3:latest" });
      if (req.url.includes("/embeddings")) return send(res, 200, { object: "list", model: "bge-m3:latest", data: vectors.map((v, i) => ({ object: "embedding", index: i, embedding: v })), usage: { prompt_tokens: 0, total_tokens: 0 } });
      return send(res, 404, { error: "unknown_path" });
    } catch (e) {
      send(res, 502, { error: String(e?.message ?? e) });
    }
  });
});
server.listen(1972, "127.0.0.1", () => console.log("J2_EMBED_BRIDGE_1972", RUN, MAP.size));