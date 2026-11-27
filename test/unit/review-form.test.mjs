import test from "node:test";
import assert from "node:assert/strict";
import { renderReviewForm } from "../../eval/review-form.mjs";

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
});
