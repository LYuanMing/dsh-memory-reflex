import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { OpenVikingClient } from "../../core/retrieval/client.mjs";
import { makeConfig } from "../helpers.mjs";

test("credential file supplies the key only when config and env do not", () => {
  const dir = mkdtempSync(join(tmpdir(), "reflex-cred-"));
  const file = join(dir, "ovcli.conf");
  writeFileSync(file, JSON.stringify({ url: "http://127.0.0.1:1934", api_key: "file-key" }));
  const base = makeConfig({ openviking: { baseUrl: "http://127.0.0.1:1934", apiKeyEnv: "", credentialsFile: file } });
  const client = new OpenVikingClient(base);
  assert.equal(client.headers().authorization, "Bearer file-key");

  const explicit = makeConfig({ openviking: { baseUrl: "http://127.0.0.1:1934", apiKeyEnv: "", apiKey: "cfg-key", credentialsFile: file } });
  assert.equal(new OpenVikingClient(explicit).headers().authorization, "Bearer cfg-key");

  const missing = makeConfig({ openviking: { baseUrl: "http://127.0.0.1:1934", apiKeyEnv: "", credentialsFile: join(dir, "absent.conf") } });
  assert.equal(new OpenVikingClient(missing).headers().authorization, undefined);
});
