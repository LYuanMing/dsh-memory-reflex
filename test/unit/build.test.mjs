import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runtimeBuild, runtimeFiles, runtimeFingerprint } from "../../core/runtime/build.mjs";

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "reflex-build-"));
  mkdirSync(join(root, "core", "need"), { recursive: true });
  mkdirSync(join(root, "docs"), { recursive: true });
  writeFileSync(join(root, "package.json"), JSON.stringify({ name: "fixture", version: "1.2.3" }) + "\n");
  writeFileSync(join(root, "index.mjs"), "export const name = 'fixture';\n");
  writeFileSync(join(root, "core", "need", "a.mjs"), "export const a = 1;\n");
  writeFileSync(join(root, "docs", "readme.md"), "not runtime\n");
  return root;
}

test("runtime files cover the entry point and core modules only", () => {
  const root = fixture();
  try {
    assert.deepEqual(runtimeFiles(root), ["core/need/a.mjs", "index.mjs", "package.json"]);
    const build = runtimeBuild(root);
    assert.equal(build.version, "1.2.3");
    assert.equal(build.files, 3);
    assert.match(build.fingerprint, /^sha256:[0-9a-f]{64}$/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a runtime edit changes the fingerprint but a docs edit does not", () => {
  const root = fixture();
  try {
    const before = runtimeFingerprint(root);
    writeFileSync(join(root, "docs", "readme.md"), "docs changed\n");
    assert.equal(runtimeFingerprint(root), before);
    writeFileSync(join(root, "core", "need", "a.mjs"), "export const a = 2;\n");
    assert.notEqual(runtimeFingerprint(root), before);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
