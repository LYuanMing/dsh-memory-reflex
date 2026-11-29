import test from "node:test";
import assert from "node:assert/strict";
import { isErrorMarkerEntity, pickErrorFocusEntities } from "../../core/need/subject.mjs";

test("tool error focus prefers the device over the error class", () => {
  const text = "[stderr]\nWrite-Error: cannot open COM15: access denied\r\n[exit code: 1]";
  assert.deepEqual(pickErrorFocusEntities(text), ["COM15"]);
});

test("tool error focus falls back to the error class when nothing else is named", () => {
  const text = "[stderr] Write-Error: access denied";
  assert.deepEqual(pickErrorFocusEntities(text), ["Write-Error"]);
});

test("error class markers are recognised without hiding COM15", () => {
  assert.equal(isErrorMarkerEntity("Write-Error"), true);
  assert.equal(isErrorMarkerEntity("System.Exception"), true);
  assert.equal(isErrorMarkerEntity("COM15"), false);
});
