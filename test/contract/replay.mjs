#!/usr/bin/env node
import { readFileSync, readdirSync, statSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { replayTrace, renderReplay } from "../../core/runtime/replay.mjs";

function expand(arg) {
  const full = resolve(arg);
  if (arg.includes("*") || arg.includes("?")) {
    const directory = dirname(full);
    const pattern = basename(full);
    const expression = new RegExp("^" + pattern.replace(/[.+^\${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".") + "$");
    return readdirSync(directory).filter((name) => expression.test(name) && name.endsWith(".json")).map((name) => join(directory, name));
  }
  let info;
  try {
    info = statSync(full);
  } catch {
    throw new Error("no such trace: " + arg);
  }
  if (info.isDirectory()) {
    return readdirSync(full).filter((name) => name.endsWith(".json")).map((name) => join(full, name));
  }
  if (info.isFile()) return [full];
  throw new Error("not a file or directory: " + arg);
}

async function main() {
  const args = process.argv.slice(2).filter((arg) => arg !== "--json");
  const asJson = process.argv.includes("--json");
  if (!args.length) {
    console.error("usage: node test/contract/replay.mjs <trace.json|dir> [--json]");
    process.exit(2);
  }
  const files = args.flatMap(expand);
  let failed = 0;
  const all = [];
  for (const file of files) {
    let trace;
    try {
      trace = JSON.parse(readFileSync(file, "utf8"));
    } catch (error) {
      console.error(file + ": " + error.message);
      failed += 1;
      continue;
    }
    const result = await replayTrace(trace);
    all.push({ file, ...result });
    if (asJson) console.log(JSON.stringify({ file, ...result }, null, 2));
    else process.stdout.write("## " + file + "\n" + renderReplay(result));
    if (!result.ok) failed += 1;
  }
  if (failed) process.exit(1);
}

await main();
