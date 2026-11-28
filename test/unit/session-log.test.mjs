import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import zlib from "node:zlib";
import { decodeZstdFrames, parseSessionFile, stimuliFromEvents } from "../../eval/lib/session-log.mjs";

function frame(lines) {
  return zlib.zstdCompressSync(Buffer.from(lines.join("\n") + "\n", "utf8"));
}

test("decodes concatenated zstd frames", () => {
  const buf = Buffer.concat([
    frame([JSON.stringify({ type: "session", id: "s1", cwd: "D:/x" })]),
    frame([JSON.stringify({ type: "turn/start", seq: 1 }), JSON.stringify({ type: "step/start", seq: 2 })])
  ]);
  const { text, frames } = decodeZstdFrames(buf);
  assert.equal(frames, 2);
  assert.match(text, /turn\/start/);
  assert.match(text, /step\/start/);
});

test("keeps real user input and drops synthetic user-role messages", () => {
  const events = [
    { type: "user/message", seq: 1, data: { role: "user", source: { kind: "user" }, content: [{ type: "text", text: "COM15 打不开怎么办？" }] } },
    { type: "user/message", seq: 2, data: { role: "user", source: { kind: "runtime-context" }, content: [{ type: "text", text: "runtime" }] } },
    { type: "user/message", seq: 3, data: { role: "user", source: { kind: "plugin:dsh-memory-reflex" }, content: [{ type: "text", text: "<memory-reflex>" }] } },
    { type: "tool/call", data: { callId: "c1", name: "pwsh" } },
    { type: "tool/result", seq: 5, data: { message: { role: "tool", toolCallId: "c1", isError: true, content: [{ type: "text", text: "[stderr]\nException: cannot open COM15" }] } } },
    { type: "tool/result", seq: 6, data: { message: { role: "tool", toolCallId: "c1", isError: true, content: [{ type: "text", text: "[stderr]\nException: cannot open COM15" }] } } }
  ];
  const stimuli = stimuliFromEvents(events);
  assert.equal(stimuli.length, 4);
  assert.deepEqual(stimuli[0], { type: "user-message", text: "COM15 打不开怎么办？", seq: 1, turn: 0, step: 0 });
  assert.equal(stimuli[1].type, "tool-start");
  assert.equal(stimuli[1].tool, "pwsh");
  assert.equal(stimuli[2].type, "tool-result");
  assert.equal(stimuli[2].isError, true);
  assert.equal(stimuli[2].repeated, false);
  assert.equal(stimuli[3].repeated, true);
});

test("parseSessionFile reads a compressed session from disk", () => {
  const dir = mkdtempSync(join(tmpdir(), "reflex-session-"));
  const file = join(dir, "session.v4.jsonl.zstd");
  writeFileSync(file, Buffer.concat([
    frame([JSON.stringify({ type: "session", id: "s1" })]),
    frame([JSON.stringify({ type: "user/message", seq: 7, data: { source: { kind: "user" }, content: [{ type: "text", text: "hi" }] } })])
  ]));
  const parsed = parseSessionFile(file);
  assert.equal(parsed.frames, 2);
  assert.equal(parsed.events.length, 2);
  assert.equal(parsed.events[1].seq, 7);
});
