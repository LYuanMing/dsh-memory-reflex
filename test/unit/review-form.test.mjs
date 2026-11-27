import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { renderReviewForm } from "../../eval/review-form.mjs";

const ROOT = resolve(import.meta.dirname, "../..");

test("review form embeds rows and escapes script-closing text", () => {
  const rows = [{
    id: "REV-001", taskId: "T1", question: "问题", needKind: "knowledge", gapType: "definition",
    expectedDecision: "inject", decided: "inject", reason: null, tokens: 1,
    expectedFacts: [], selected: [{ id: "F1", statement: "</script><script>bad()</script>" }]
  }];
  const html = renderReviewForm(rows, { generatedAt: "2026-01-01T00:00:00.000Z" });
  assert.match(html, /REV-001/);
  assert.match(html, /answers\.human\.json/);
  assert.ok(!html.includes("</script><script>bad()"), "raw script close must not appear");
  assert.ok(html.includes(String.raw`\u003c/script`), "escaped payload is embedded");

  const sample = JSON.parse(readFileSync(resolve(ROOT, "eval/review/sample.json"), "utf8"));
  const form = readFileSync(resolve(ROOT, "eval/review/form.html"), "utf8");
  assert.equal(sample.length, 20);
  for (const row of sample) assert.ok(form.includes(row.id), "form is missing " + row.id);
});
