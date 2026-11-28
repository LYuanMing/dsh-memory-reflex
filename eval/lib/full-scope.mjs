import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseTopicsDocument } from "../../core/facts/parser.mjs";
import { sha1 } from "../../core/util/hash.mjs";

const root = resolve(import.meta.dirname, "..", "..");
const cacheDir = join(root, "eval", "cache");

export async function loadFullScope({ project, scope, client, refresh = false }) {
  mkdirSync(cacheDir, { recursive: true });
  const cachePath = join(cacheDir, "full-scope-" + project + ".json");
  if (!refresh && existsSync(cachePath)) {
    try { return JSON.parse(readFileSync(cachePath, "utf8")); } catch {}
  }
  const payload = await client.find("", { targetUri: scope, limit: 500, contextType: "memory", timeoutMs: 30000 });
  const raw = payload?.result?.memories ?? payload?.result?.items ?? [];
  const topics = [];
  for (const item of raw) {
    const uri = String(item?.uri ?? "");
    if (!uri.endsWith(".md")) continue;
    if (!uri.startsWith(scope)) continue;
    topics.push(uri);
  }
  const facts = [];
  const seen = new Set();
  for (const uri of topics) {
    let text = "";
    try { text = String(OpenVikingText(await client.read(uri, { timeoutMs: 15000 }))); } catch { continue; }
    const doc = parseTopicsDocument(text, { uri, docRevision: sha1(text), scopeUri: scope });
    for (const f of doc.facts ?? []) {
      if (seen.has(f.id)) continue;
      seen.add(f.id);
      facts.push(f);
    }
  }
  const out = { project, scope, generatedAt: new Date().toISOString(), topics: topics.length, facts };
  writeFileSync(cachePath, JSON.stringify(out), "utf8");
  return out;
}

function OpenVikingText(payload) {
  if (typeof payload === "string") return payload;
  const d = payload?.data ?? payload;
  if (typeof d === "string") return d;
  return d?.result ?? d?.content ?? d?.text ?? "";
}
