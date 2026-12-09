# Reflex 2.0 P0–P5 Isolated Implementation Report

Status: P0_P5_ISOLATED_ZERO_CALL_PASS_WITH_LIMITATIONS
Date: 2026-12-09
Branch: joint/m14964-integration
Base commit: ae73018
Scope: DSH Memory Reflex + Memory OS read-only interfaces, isolated only.

## 0. Executive verdict

This round performed the requested P0 audit and an isolated P1–P5 implementation. It did not
connect production OpenViking 1934/1939, did not restart the user's DSH, did not call a real
completion or embedding model, did not change autoCapture, and did not enable production
Active/Tier2/L2/Canary/V4.

The new Reflex 2.0 chain is implemented and passes deterministic unit/integration tests plus a
five-scenario zero-call harness (18/18 checks). The evidence proves the internal event and
selection plumbing, not task quality improvement on a real model.

| Phase | Status | Meaning |
| --- | --- | --- |
| P0 audit | PASS_WITH_LIMITATIONS | Code, event, compaction and Memory OS interfaces audited; production not contacted |
| P1 SessionTaskModel | PASS_WITH_LIMITATIONS | Implemented, wired and zero-call tested; deterministic extractive model, not a semantic planner |
| P2 Predictive/Active/Recovery Need | PASS_WITH_LIMITATIONS | Predictive Needs generated from the task model; existing Active/Recovery preserved |
| P3 RollingCandidatePool | PARTIAL | Session-scoped rolling pool implemented and served through existing gates; cross-session provenance is P6 and not implemented |
| P4 Incremental injection | PARTIAL | Gate states and append/request-header distinction implemented; zero-call request body captured, real provider wire not captured in this round |
| P5 Context Epoch / retention | PASS_WITH_LIMITATIONS | Real DSH compaction contract consumed; lost/retained replay passes; retention is text/evidence heuristic |
| P6 cross-session association | NOT_IMPLEMENTED | Deferred to the next phase |
| P7 real-task experiment | NOT_VERIFIED | Deliberately not run; requires separate approval and budget |

## 1. P0 audit

Deliverables:

- docs/joint/j2/reflex2/CONTINUOUS_MEMORY_ARCHITECTURE_AUDIT.md
- docs/joint/j2/reflex2/CONTINUOUS_MEMORY_CURRENT_STATE.json
- docs/joint/j2/reflex2/CONTINUOUS_MEMORY_GAP_ANALYSIS.md
- docs/joint/j2/reflex2/probes/compaction-contract-probe.mjs
- docs/joint/j2/reflex2/probes/COMPACTION_CONTRACT_PROBE.json

Principal findings:

1. Existing Reflex is a Need-driven, request-boundary fact injector. It is not a Session-aware
   continuous memory system.
2. The existing compaction path was wrong for real DSH. It treated a numeric surfaceOp
   range as the shadowed set. Real compaction emits compaction/start, compaction/summary,
   a checkpoint, and compaction/end; shadowedSeqs is authoritative and
   shadowedRange.start may be greater than shadowedRange.end. A runtime-context
   system/message replace is not a compaction.
3. ActivationPool is a bounded activation cache, not a task-aware rolling candidate pool.
   It has no sub-goal origin, why-entered history, context epoch, or task-model relevance.
4. DecisionFrame uses the last three observations; there was no SessionTaskModel with
   goal, sub-goals, plan, current step, open questions and version history.
5. Predictive retrieval did not exist. Potential Needs were derived only from existing pool
   entries.
6. Fact/Topic records have no session provenance. P6 needs a read-only SessionArchive adapter;
   it must not infer provenance from Topic URIs.
7. The old compaction probe reproduced the defect 13/13: reversed range removed zero seqs,
   a compacted injection remained known, and a non-contiguous set was missed.

P0 itself was static/offline. No production service was queried.

Note: `docs/joint/j2/reflex2/probes/COMPACTION_CONTRACT_PROBE.json` is the
**pre-fix baseline** (`passed: true`, `defectConfirmed: true`). Re-running the probe against
this commit is expected to print `passed: false` / `defectConfirmed: false` because the
compaction defect no longer reproduces. That is post-fix behavior, not a new failure. The
zero-call harness is the current pass/fail gate.

## 2. Implemented P1–P5 modules

### P1 — SessionTaskModel

core/session/task-model.mjs

- Deterministic, versioned, bounded.
- Fields: primaryGoal, entities, projects, constraints, subGoals, currentStep,
  executionPlan, openQuestions, knownRequirements, compactionSummaries, previousGoals,
  sourceEvents, version, updatedAt.
- Event inputs: user message, assistant message/plan, tool result, compaction summary.
- Explicit correction preserves the previous goal. A routine tool failure updates the current
  step but does not replace the primary goal or create a domain recovery question.
- Message-id deduplication prevents the same historical message from being applied on every
  pre-step.
- app.mjs consumes user and assistant messages in chronological order at pre-step, and
  assistant messages again through agent/session/event; duplicate IDs are ignored.

### P2 — Predictive / Active / Recovery Needs

core/session/predictive-needs.mjs

- Generates bounded task-level Needs from the SessionTaskModel with
  source.kind = "predictive", layer = "task", persistent = true, and a deterministic ID.
- Covers feasibility, timing, protocol, interface, architecture, power, condition, parameter
  and definition gaps where the task text supports them.
- Existing Active Need detection and Recovery Need detection are unchanged. Predictive Needs
  are additive; the existing rules remain authoritative for local execution and failure.
- Predictive Need generation is keyed by task-model version, so it is not regenerated on every
  step. Application adds at most reflex2.maxPredictiveNeeds.

### P3 — RollingCandidatePool

core/session/candidate-pool.mjs

- Session-scoped, bounded (soft 32 / hard 64 / 128 KiB default), TTL based.
- Per candidate: canonical fact, local ID, topic URI, statement, evidence, conditions,
  lifecycle, origin(s), related Need IDs / sub-goal IDs, relevance, scope, status,
  retrieved/evaluated timestamps, context epoch, why-entered history, revision.
- Deduplicates by canonical fact identity; keeps all origins and related Needs; merges maximum
  relevance.
- Status order: retrieved < qualified < selected < rejected < expired < superseded.
- TTL, soft/hard capacity and byte eviction; facts with task lanes get protection in the
  existing activation pool, not in this pool.
- Runtime ingests facts from initial recall, async recall, selection, recovery, discovery and
  pool warming, then serves matching candidates to open Needs. A pool candidate still passes
  lifecycle, evidence, entity/attribute grounding, condition, scope, context-dedup and token
  gates. The pool is not an injection allowlist.
- Not implemented: authorized historical-session association/provenance (P6).

### P4 — Incremental injection states

core/runtime/injection-gate.mjs and app.mjs

- States: idle, retrieved, selected, append_pending, injected_into_request,
  retained_after_compaction, needs_reinjection, rejected, expired.
- markInjected records the appended message as append_pending; only a real DSH
  request/header event upgrades it to injected_into_request and records requestSeq.
- The existing four-stage gate remains intact. Stage 4 is the request-message list; the
  finer status distinguishes "message appended" from "provider request header observed".
- Selection still uses the existing deterministic pipeline. SessionKnowledge/ContextKnowledge
  suppress facts already visibly present, including after compaction when retention says the
  knowledge survived.

### P5 — Context Epoch and retention

core/session/context-epoch.mjs plus runtime integration.

- Consumes compaction/start, compaction/summary, the checkpoint with surfaceOp/sourceEventSeqs,
  and compaction/end.
- shadowedSeqs is authoritative; shadowedRange is retained only as metadata and is not
  iterated. Reversed ranges are harmless.
- Retention states: retained_full, retained_partial, condition_lost, evidence_lost, lost,
  unknown.
- A fully retained fact is not marked compacted and does not get a recovery Need.
  Lost/partial/condition/evidence loss creates a bounded retention-recovery Need only when the
  fact is still task-relevant. Unknown never becomes "retained".
- Epoch records retain compactionId, summary seq, checkpoint seq, shadowed set, token count,
  provider/model metadata, per-fact retention and needsReinjection.
- ContextKnowledge also pre-scans compaction summaries for shadowedSeqs, so it no longer relies
  on a numeric range.
- Limitation: retention is determined by summary text, exact statement visibility, condition
  markers and evidence/source markers. It is deterministic and conservative, not a semantic
  summary checker.

## 3. Zero-call validation

Harness: docs/joint/j2/reflex2/zero-call/reflex2-zero-call.mjs

- No HTTP model call, no embedding call, no production OpenViking.
- Uses a local mock router returning two fixed facts.
- Serializes the exact next model message array to a request body and hashes it.
- Emits a checkpoint and a request/header event after task-start injection so the gate status
  is verified end to end inside the harness.

Result: docs/joint/j2/reflex2/zero-call/REFLEX2_ZERO_CALL_RESULT.json
(passed: true, 18 checks, 0 failed).

| Scenario | Observed | Check |
| --- | --- | --- |
| Task start HI2821/TSCH | step 1 no injection; step 2 injection; 5 predictive Needs; 1 pool candidate; request contains FREF2-001 and <memory-reflex>; status reaches injected_into_request after request/header | pass |
| Assistant plan change | 3-step plan parsed; 10 predictive Needs; step 2 injection | pass |
| No-memory control | step 1/2 no injection, pool 0, abstain no_selection | pass |
| Compaction lost | retention lost; one recovery Need; step 3 re-injects the fact | pass |
| Compaction retained | retention retained_full; zero recovery Needs; step 3 does not re-inject | pass |

Request evidence:

- docs/joint/j2/reflex2/zero-call/captures/task-start.request.json
  sha256 abd271dac9bfff8d15d3f9d45a09e220cf8e40249623a71e74c9c046b1394fad
- docs/joint/j2/reflex2/zero-call/captures/compaction-lost.request.json
  sha256 cb40ec5e88d14bfd1138eaa6a40297421cb3f8a5e03aa365ee59c2d8089a8ba3
- docs/joint/j2/reflex2/zero-call/captures/compaction-retained.request.json
  sha256 4e87c9c73234f146af7867dcf2a6a27e512980b001e7882f2340726ada227c28
- Result JSON sha256
  42f296ee14940df14b6c842cf8a7383fda2571551b0ef75b869315d7284c4122

This is a serialized mock request body, not a captured provider wire request. Actual provider
delivery remains NOT_VERIFIED for Reflex 2.0.

## 4. Tests

Command: npm test (Node test runner, all unit/contract/integration)

- 800 tests
- 781 passed
- 0 failed
- 19 skipped (live/production-dependent tests)
- exit 0

New focused tests include:

- task-start task model and predictive Needs;
- assistant plan ingestion and message-id dedupe;
- rolling candidate origin/dedupe/serve/expiry;
- real DSH compaction lifecycle with reversed shadowedRange;
- runtime-context system/message replace is not compaction;
- context awareness uses shadowedSeqs;
- lost fact re-injected after compaction;
- retained fact not re-injected;
- gate append_pending versus injected_into_request;
- P0 compaction contract probe 13/13.

## 5. Files changed

Core:

- core/session/task-model.mjs (new)
- core/session/predictive-needs.mjs (new)
- core/session/candidate-pool.mjs (new)
- core/session/context-epoch.mjs (new)
- core/runtime/app.mjs
- core/runtime/injection-gate.mjs
- core/config/schema.mjs
- core/context/awareness.mjs
- core/state/store.mjs
- core/state/working-memory.mjs
- core/state/session-knowledge.mjs

Tests and evidence:

- test/unit/reflex2-continuous.test.mjs (new)
- test/unit/runtime-injection-gate.test.mjs
- test/integration/app.test.mjs
- docs/joint/j2/reflex2/ (P0 audit, probe, zero-call harness/result/captures)

Config default is reflex2.enabled = false. No production patch was installed.

## 6. Honest limitations

1. Task model is extractive, not semantic. It does not use a model to infer plans or goals.
   A task switch is recognized through an explicit correction phrase; a completely new task
   without correction is recorded as a sub-goal. This is safer than replacing the goal, but it
   is not full task understanding.
2. Task model is session-runtime state. It is not yet included in SessionPersistence; a DSH
   restart currently loses the model and rolling pool. The existing injection ledger/known
   index still restore. This must be fixed before claiming long-lived continuous memory.
3. Predictive Needs are template-based. They can be noisy and are capped. The control task
   produced two predictive Needs but zero injection, which is the desired safety behavior but
   also shows that predictive Need generation and injection are separate decisions.
4. Rolling pool is not cross-session. It ingests facts from the current retrieval scope only.
   Authorized historical-session provenance and association are P6 and not implemented.
5. Selection is still the old deterministic gate. No gate was weakened. The pool adds
   candidates; it does not bypass lifecycle, evidence, grounding, condition, scope or token
   checks.
6. P4 wire proof is partial. The harness proves the serialized mock request contains the fact
   and the gate reaches injected_into_request after a synthetic request/header. It does not
   prove a real provider received the bytes.
7. P5 retention is text/evidence heuristic. A summary can paraphrase a fact and be classified
   lost; that causes conservative re-injection, not silent suppression. Unknown is never
   treated as retained.
8. No P6/P7. No cross-session association and no real HI2821/FaNTaS/control task run. No
   task-benefit claim is made. Mock success is not model benefit.
9. No production change. Production 1934/1939, pending, schema, embedding, autoCapture and
   Active/Tier2/V4 remain untouched.

## 7. Next gate (requires user approval)

Before any real-task experiment or production consideration, the next isolated step should be:

1. Wire taskModel, rollingPool and compactionEpochs into persistence/restore with an explicit
   schema version and tests (DSH restart continuity).
2. Build P6 read-only SessionArchive adapter with user authorization/scope and no instruction
   inheritance.
3. Run the frozen HI2821, FaNTaS and no-memory control material through DSH headless with a
   mock provider first; capture the actual provider request body and gate status.
4. Only then request a bounded real-model budget for A/B/C/D task-benefit and compaction tests.
5. Keep production Shadow/default OFF; no production Active or write-path expansion.

## 8. Reproduction

    cd D:/OpenVikingData/dsh-memory-reflex
    # historical pre-fix baseline: on this fixed commit it should report defectConfirmed=false
    node docs/joint/j2/reflex2/probes/compaction-contract-probe.mjs
    # current pass/fail gate: 18/18 checks, exits non-zero on failure
    node docs/joint/j2/reflex2/zero-call/reflex2-zero-call.mjs
    npm test

The zero-call harness writes its request captures under
docs/joint/j2/reflex2/zero-call/captures/ and exits non-zero if any of its 18 checks fail.
