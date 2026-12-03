import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { fileURLToPath } from "node:url";
import { isRealUserMessage } from "../../core/runtime/app.mjs";

const officialDir = process.env.OPENVIKING_OFFICIAL_PLUGIN
  || fileURLToPath(new URL("../../../_work/g03/node_modules/@openviking/dsh-memory-plugin", import.meta.url));
const available = existsSync(officialDir + "/capture.mjs");
const skip = available ? false : "official @openviking/dsh-memory-plugin 0.5.42 not installed; set OPENVIKING_OFFICIAL_PLUGIN";

function reflexMessage(text = "reflex block") {
  return {
    id: "reflex-test",
    role: "user",
    source: { kind: "plugin:dsh-memory-reflex", plugin: "dsh-memory-reflex", form: "notice", summary: "本次回忆" },
    content: [{ type: "text", text }]
  };
}

function realUserMessage(text = "真实用户输入") {
  return { id: "real-user", role: "user", source: { kind: "user" }, content: [{ type: "text", text }] };
}

test("G03 self-recognition: reflex injection is not a real user stimulus", () => {
  assert.equal(isRealUserMessage(reflexMessage()), false);
  assert.equal(isRealUserMessage({ ...reflexMessage(), source: { kind: "plugin:openviking-memory", plugin: "openviking-memory" } }), false);
  assert.equal(isRealUserMessage({ role: "user", source: { kind: "plugin:openviking-memory", plugin: "openviking-memory" }, content: [{ type: "text", text: "official recall" }] }), false);
  assert.equal(isRealUserMessage(realUserMessage()), true);
});

test("G03 official capture: reflex injection is filtered as synthetic", { skip }, async () => {
  const mod = await import(pathToFileURL(officialDir + "/capture.mjs").href);
  const { pluginMessage, captureEvent, promptText, isOpenVikingPluginMessage } = mod;
  const officialRecall = pluginMessage("official recall block", { form: "recall" });

  assert.equal(isOpenVikingPluginMessage(officialRecall), true);
  assert.equal(isOpenVikingPluginMessage(reflexMessage()), false);
  assert.equal(captureEvent({ type: "user/message", data: reflexMessage() }, {}), null);
  assert.notEqual(captureEvent({ type: "user/message", data: realUserMessage() }, {}), null);

  const prompt = promptText([officialRecall, reflexMessage(), realUserMessage()]);
  assert.equal(prompt, "真实用户输入");
});
