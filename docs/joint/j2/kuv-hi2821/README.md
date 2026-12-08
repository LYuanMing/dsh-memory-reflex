# J2-KUV-HI2821 — real-topic memory-utility task

This package executes a real project task twice, in two isolated workspaces:
one arm has no project memory, the other has a read-only Memory Reflex snapshot
of the sparklink-eval project memory. The outputs are judged blind.

## Why this topic

The user asked for a real internal topic, not a synthetic private-value task.
The chosen topic is the Hi2821/BS21E RF architecture and the feasibility of
precise-time multi-send/single-receive. The project memory contains many rounds
of measurements, including claims that were later retracted or scoped.

## Layout

- TASK_SPEC.md — contract, strict definition, required outputs.
- workspaces/arm-a/ — no-memory arm.
- workspaces/arm-b/ — memory-enabled arm (local read-only snapshot).
- MEMORY_CORPUS/ — curated 25-topic snapshot used to build B's memory.
- MEMORY_CORPUS_MANIFEST.json — topic/claim manifest and hashes.
- BASELINE_FINGERPRINT.json — input and workspace hashes before execution.
- preflight.mjs / PREFLIGHT_RESULT.json — package validation.
- HIDDEN_JUDGE_SPEC.md — 110-raw-point blind rubric, normalized to 100.
- reference/GOLD_REPORT.md — internal reference, not visible to either arm.
- EXPERIMENT_CONFIG.json / BUDGET_ENFORCEMENT.json — design and stop rules.
- JUDGE_PACKET/ — created after both arms finish; randomized submissions.
- J2_KUV_HI2821_RESULT.json / J2_KUV_HI2821_REPORT.md — final scores and
  qualitative comparison.
- POST_JUDGE_FACT_CHECK.md — post-judge review of two factual ambiguities.

## Reproduce

    node preflight.mjs
    # run each arm in its workspace, or use the two isolated conversations
    # then package submissions and score with the independent judge

See JUDGE_PACKET/JUDGE_RESULT.md for the blind report and
JUDGE_PACKET/JUDGE_ADDENDUM.md for the one-point A7 correction.

The task is intentionally not a unit test: it measures whether the memory
fixture improves architecture reconstruction, driver specificity, and the
feasibility verdict under a real evidence history.
