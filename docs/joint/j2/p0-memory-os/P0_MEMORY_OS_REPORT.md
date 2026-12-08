# P0 Memory OS Recovery — Final Report

Generated: 2026-12-09
Session: `dsh-session-3a934d98-76a9-4cd1-b74b-d274c2085a94`
Verdict: **PARTIALLY RESTORED** — the production read chain and historical recovery are usable; the normal Capture → Candidate → Commit → Worker → Reflex-reuse path is not fully verified.

## Verdict by acceptance area

| Area | Status | What was actually shown |
|---|---|---|
| Historical completeness | **production-tested** | 755 failed IDs accounted for; 0 missing; 0 exact-ID/content mismatch; 224 genuinely absent messages recovered; 956 topic files with 0 exact duplicate bodies |
| Recall | **production-tested** | 1934 healthy; 1939/1940 served registry-final (940 topics / 14,983 facts); recovered topic found at score 0.800; F001 resolves fresh |
| Runtime Injection | **isolated-tested** | ON appended a real fact to request 3; OFF had zero blocks and logged `runtime_off`; mock model only; production profile is Shadow + default OFF |
| Capture | **partially-tested** | official plugin captured 4,003 tokens at prompt boundaries; no auto-commit fired; candidate queue not independently verified |
| Commit | **partially-tested** | recovery archives committed 229 adds/306 updates/11 deletes with 0 warnings and published; normal capture→commit path not exercised |
| Worker | **partially-tested** | read-only shadow worker running, backlog 0, dead letters 0; persistent upstream error and duplicate worker processes |
| Production safety | **production-tested** | pre-write backup (972 files), no pending replay/deletion, 1939 read-only, no schema/policy/Active/Tier2/V4 change |

## 1. Historical completeness

The original failure set was three archives: `archive_311`, `archive_322`, `archive_324`, containing 755 failed message IDs. The audit result is:

- 312 archives total; 309 done; 755 failed IDs.
- **755 / 755 are `same_content_new_id`**: their content is present under a different message ID.
- **missing = 0**; **exact_id_content_mismatch = 0**.
- 36,303 done messages; 2 duplicate-content groups with 2 extra rows (same content, not missing content).
- 956 topic `.md` files; **0 exact duplicate topic-body groups**.

The actual never-recovered set was 224 IDs, not 531. The 531 were same-content/new-ID rows whose first-120-character snippet had previously caused the old resubmit script to skip them. The ID-aware recovery used stable-key canonical hashes and exact candidate-ID lookup, resubmitted only absent IDs, and reached DONE 224/224. The old resubmit process was not rerun.

Recovery topic operations: 184 archives with operations, **229 adds, 306 updates, 11 deletes, 0 skipped, 0 warnings**. Of 227 add facts, 216 files remain present; 11 add targets were later deleted and 35 were only partially retained under the same topic because of consolidation/splits. This is a topic-layout caveat, not message omission.

Evidence: `recovery/FINAL_RECOVERY_AUDIT.json`, `recovery/FINAL_RECOVERY_SUMMARY.json`, `recovery/MESSAGE_ID_MANIFEST.jsonl`.

## 2. Recall

- OpenViking 1934: `/health` 200, version 0.5.3.
- Recall proxy 1939: read-only, **940 topics / 14,983 facts**, generated 2026-12-08T17:22:44Z.
- Fact API 1940: **940 topics / 14,983 facts**, read-only, 940 source files scanned.
- Recovered topic `dsh-memory-reflex/recall-scheduler-class-runtime.md` is returned by 1939 search at score **0.800**.
- Fact API resolves `dsh-memory-reflex/reflex-p3-knowledge-module-implementation.md` F001 to `fact-6efdacc923cd6e3f1279`, source status **fresh**.
- 1942 remains the older staging snapshot (928 topics / 14,936 facts); only 1939 and 1940 were moved to `registry-final`.

The 16-file difference between 956 topic files and 940 indexed topics is exactly the 16 `.abstract.md` / `.overview.md` summary files, which are excluded by design. All fact-bearing topics are indexed.

## 3. Runtime Injection

An isolated active-mode profile with a deterministic mock model was used. ON injected fact `F93e7294f4b` from `sparklink-eval/hi2821-burn-and-bench.md` into agent request 3 (request body SHA-256 `dbbd38309c833a0e1756e5e7b471a49f9ad41e8df17b43f79aaf894cf6842f9c`). OFF had zero injection blocks and logged `runtime_off` plus retrieval suppression.

The new explainability panel was also run live in Shadow: all four stages are visible, Selection is explicitly marked **simulated**, and Serialization / Model Request remain **not_run**. This is a display-only Shadow result and is not counted as injection.

Production desktop remains `mode: shadow` with `runtimeInjection.defaultEnabled: false`. No production injection occurred.

## 4. Capture

The official plugin hook shows `capturedSinceCommit: 4003`, commit policy `pending_token_threshold: 8000`, and `recallBlock: null`. Capture is happening at prompt boundaries, but no auto-commit fired for that session. The production session still reported pending tokens and an old last-commit timestamp.

The Capture **candidate queue** was not independently verified for source anchors, dedupe and isolation. Do not claim the full Capture path is production-verified.

## 5. Commit

The controlled recovery commits wrote through the production session path with audited operations: 229 adds, 306 updates, 11 deletes, 0 warnings. The derived registry was then built and published:

- Generation: `gen-20261208T1722448-8c0ebe49`
- 940 topics / 14,983 facts / 0 retired
- Corpus digest `4629f6a3cfaf8866905b7f024619e34f35aaae9e2c64595c2b8424aa9e88d3ef`
- Facts digest `8c0ebe4984295e06e0ca14b9b8cc269033f85764fb7657f71773474af15d686f`
- Index digest `e985f0ce152ca90832c419256c0d1da21d985fd4ba15e1fa7dfca9de8c9f4431`
- Source topics unchanged: 956 files, fingerprint `fc3ced1f30935c5d5472287d9ed4532ba7f0632625a4658e5c0f857d2ad0231c`

Publication: `D:/OpenVikingData/_work/p0-recovery/publication-final`.

Normal capture→candidate→commit was not exercised end to end; no unguarded production auto-commit was enabled. Deletes, migrations, identity replacement and multi-topic destructive operations remain manual.

## 6. Worker

The production read-only shadow worker reports:

- state `running`, PID `8060`, cycles `4148`
- queue 1,653 total events, backlog `0`, unprocessed `0`, dead letters `[]`
- last cycle 2026-12-08T17:30:45.808Z
- persistent `last_error: "tasks query failed with HTTP status 0"`

A second worker process (PID `2680`) is running against the same state directory. It was not killed blindly because both processes share the state and the ownership of the status file is ambiguous. Worker health is therefore not clean enough to call production-verified.

## 7. Production safety

- Pre-write topic backup: `D:/OpenVikingData/_work/p0-recovery/backup/topics-20261208T235402`, 972 files, manifest SHA-256 `af2fd91c55feee8e36fdfed35fd824b04ae32377ae2d1eca7fdfe51e16b78e9b`.
- No pending deletion or replay; 1939 remained read-only.
- No production 1934 config, `ov.conf`, schema, embedding, index policy or memory policy was edited.
- No production Active, Tier2, Canary or V4 was enabled.
- The production desktop plugin remains Shadow and default OFF.

## Conflict-arbitration audit (risk remains)

`recovery/CONFLICT_AUDIT.md` records a real lossy behavior in `streaming_memory_updater.py`:

- `add + update` on one URI → add-only knowledge is dropped; update wins.
- `update + delete` → delete intent is dropped; update wins.
- `add + delete` → delete is dropped; add wins.
- `add + update + delete` → update wins; add-only and delete intent are lost.
- Warnings contain only kind + URI, not payload/hash, so a dropped operation cannot be reconstructed from the warning alone.

The CAS path in `memory_updater.py` re-reads current content and uses `expected_revision`; a stale revision raises `ConflictError`, so an old snapshot cannot silently overwrite newer content. This was code-inspected, not destructively probed. The conflict loss was **not patched during recovery**; fixing it needs a separate approval because it changes production arbitration behavior.

## What is usable now

- Production 1934 remains up; 1939 and 1940 serve the recovered registry read-only.
- Historical content is recallable through 1939 search and resolvable through the Fact API.
- The recovery is auditable by message ID and content hash; no message content is missing.

## What is not proven

- **Full Reflex reuse of a newly committed fact by a new task**: the new topic is recallable via 1939/Fact API, but a prior new-task Reflex attempt produced Needs whose candidates were rejected (entity/attribute mismatch). Do not claim this end-to-end path.
- **Normal Capture → Candidate → Commit → Publication** without the recovery harness.
- **Clean Worker health** (persistent upstream error; duplicate process).
- **Production injection**: production is Shadow only.

## Recommended next safe steps

1. Resolve the duplicate worker ownership and the `HTTP status 0` task-query error before declaring Worker healthy.
2. Exercise one controlled Capture → candidate → Commit on a non-critical topic with source anchors and dedupe checks.
3. Add a small, separately approved conflict-arbitration fix that preserves add-only knowledge and records full dropped-op payloads.
4. Only then attempt a new-task Reflex reuse test with a Need whose entity/attribute actually matches the committed topic.
