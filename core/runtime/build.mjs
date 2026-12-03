import { createHash } from "node:crypto";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// A 14-day Shadow window is only evidence for the code that actually produced
// it. Git HEAD is not a runtime identity (docs and tests also move it), so the
// plugin stamps a hash of the files that can change behavior.
export const PLUGIN_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");

function normalize(relativePath) {
  return relativePath.split("\\").join("/");
}

function walkMjs(root, dir, out) {
  const full = join(root, dir);
  let entries;
  try { entries = readdirSync(full, { withFileTypes: true }); } catch { return; }
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    const rel = dir ? dir + "/" + entry.name : entry.name;
    if (entry.isDirectory()) walkMjs(root, rel, out);
    else if (entry.isFile() && entry.name.endsWith(".mjs")) out.push(normalize(rel));
  }
}

export function runtimeFiles(root = PLUGIN_ROOT) {
  const out = ["index.mjs", "package.json"];
  walkMjs(root, "core", out);
  return [...new Set(out)].sort();
}

export function runtimeBuild(root = PLUGIN_ROOT) {
  const hash = createHash("sha256");
  const files = runtimeFiles(root);
  for (const rel of files) {
    hash.update(rel);
    hash.update("\0");
    hash.update(readFileSync(join(root, rel)));
    hash.update("\0");
  }
  let version = null;
  try { version = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version ?? null; } catch { /* keep null */ }
  return { fingerprint: "sha256:" + hash.digest("hex"), version, files: files.length };
}

export function runtimeFingerprint(root = PLUGIN_ROOT) {
  return runtimeBuild(root).fingerprint;
}

// Kept for callers that only need to know whether a directory looks like a
// plugin checkout, without hashing it.
export function isPluginRoot(root) {
  try { return statSync(join(root, "index.mjs")).isFile() && statSync(join(root, "core")).isDirectory(); } catch { return false; }
}
