/**
 * Canonical provenance for review labels. Model output must never be reported
 * as independent human annotation (user decision 2026-11-28).
 */
export const LABEL_SOURCES = Object.freeze([
  "human_review",
  "external_llm_review",
  "assistant_curated",
  "synthetic_control"
]);

const ALIASES = new Map([
  ["human", "human_review"],
  ["human_review", "human_review"],
  ["human-reviewed", "human_review"],
  ["external_llm_review", "external_llm_review"],
  ["external-llm", "external_llm_review"],
  ["external-llm-review", "external_llm_review"],
  ["assistant_curated", "assistant_curated"],
  ["assistant", "assistant_curated"],
  ["synthetic_control", "synthetic_control"],
  ["synthetic", "synthetic_control"],
  ["control", "synthetic_control"]
]);

export function normalizeLabelSource(value) {
  const key = String(value ?? "").trim().toLowerCase();
  return ALIASES.get(key) ?? null;
}

export function assertLabelSource(value) {
  const normalized = normalizeLabelSource(value);
  if (!normalized) throw new Error("unknown labelSource: " + String(value));
  return normalized;
}

export function isHumanLabelSource(value) {
  return normalizeLabelSource(value) === "human_review";
}

/** Dataset labelSource values used by eval/snapshot-v2 tasks. */
export const DATASET_LABEL_SOURCES = Object.freeze({
  "human-review-2026-11-28": "external_llm_review",
  "assistant-curated-anchored-2026-11-28": "assistant_curated",
  "negative-control-2026-11-28": "synthetic_control"
});

export function datasetLabelSource(value) {
  return DATASET_LABEL_SOURCES[String(value ?? "")] ?? "assistant_curated";
}
