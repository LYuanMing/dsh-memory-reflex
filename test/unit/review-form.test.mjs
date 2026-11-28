import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { renderReviewForm, REVIEW_DIMENSIONS } from "../../eval/review-form.mjs";

const ROOT = resolve(import.meta.dirname, "../..");

test("review form exposes eight dimensions, uncertain and invalid_sample, and hides machine labels", () => {
  const rows = [{
    id: "R-001", taskId: "T1", question: "问题", needKind: "knowledge", gapType: "definition",
    decided: "inject", reason: null, tokens: 1,
    selected: [{ id: "F1", statement: "</script><script>bad()</script>" }], prior: null
  }];
  const html = renderReviewForm(rows, { generatedAt: "2026-01-01T00:00:00.000Z" });
  assert.equal(REVIEW_DIMENSIONS.length, 8);
  for (const dim of REVIEW_DIMENSIONS) assert.ok(html.includes(dim.label), "missing dimension " + dim.label);
  assert.ok(html.includes("invalid_sample"), "invalid_sample option must exist");
  assert.ok(html.includes("不确定"), "uncertain option must exist");
  assert.ok(!html.includes("expectedDecision"), "machine expectation must not be embedded");
  assert.ok(!html.includes("</script><script>bad()"), "raw script close must not appear");
  assert.ok(html.includes("\\u003c/script"), "escaped payload is embedded");
});

test("generated packages cover all 100 samples and the remaining 80", () => {
  const sample = JSON.parse(readFileSync(resolve(ROOT, "eval/review/sample-v2.json"), "utf8"));
  const audit = JSON.parse(readFileSync(resolve(ROOT, "eval/review/audit-v2.json"), "utf8"));
  assert.equal(sample.length, 100);
  assert.equal(audit.rows.length, 100);
  assert.equal(sample.filter((r) => r.prior).length, 20);
  assert.equal(sample.filter((r) => !r.prior).length, 80);
  assert.equal(audit.labelSources.human_review, 0, "no row may claim human review");
  assert.equal(audit.labelSources.external_llm_review, 20);
  assert.equal(audit.labelSources.assistant_curated, 60);
  assert.equal(audit.labelSources.synthetic_control, 20);
  for (const row of sample) {
    assert.ok(!("expectedDecision" in row), "sample row leaks expectedDecision");
    assert.ok(!("expectedFacts" in row), "sample row leaks expectedFacts");
  }

  const form = readFileSync(resolve(ROOT, "eval/review/form-v2.html"), "utf8");
  for (const row of sample) assert.ok(form.includes(row.id), "form is missing " + row.id);
  const remaining = readFileSync(resolve(ROOT, "eval/review/form-v2-remaining.html"), "utf8");
  for (const row of sample.filter((r) => r.prior)) {
    assert.ok(!remaining.includes('"id":"' + row.id + '"'), "remaining form must exclude " + row.id);
  }
});
