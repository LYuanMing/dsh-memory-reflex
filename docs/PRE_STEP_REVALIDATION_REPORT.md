# Pre-Step Revalidation Report

**Status**: Implemented / Tested (unit and integration paths); real concurrent mutation not induced.
**Date**: 2026-11-30
**Code**: `core/select/validity.mjs` (`assessKnowledgeValidity`, `revalidateGroups`), `core/runtime/app.mjs` (`applyKnowledgeValidity`, pre-step `revalidateGroups`), `core/retrieval/fact-api.mjs` (`ensureReady`, `searchFacts`, revision fields)
**Tests**: `test/unit/validity.test.mjs` 13/13, `test/integration/app.test.mjs` 30+ path tests, `test/integration/fact-api-v2-live.test.mjs` 7/7

## 1. What is rechecked before injection

The final pre-injection pass runs after selection and before `InjectionController.attempt`. It reuses the same groups, but with the latest runtime facts:

| Check | Failure reason | Source of the latest value |
|---|---|---|
| Assertion revision | `assertion_revision_mismatch` | `state.assertionRevisions` recorded from the latest Fact API fetch |
| Source revision | `source_revision_mismatch` | `state.sourceRevisions`, keyed by `topic|<uri>` or `fact-api|<uri>` |
| Registry generation | `generation_mismatch` | `state.factApiGeneration` |
| Relation revision | `relation_revision_mismatch` | `state.relationRevision` / v2 health |
| Risk revision | `risk_revision_mismatch` | `factApi.lastHealth.riskRevision` or `state.factApiRiskRevision` |
| Project scope | `scope_revoked` | `runtimeFacts.allowedScopes` (session scope + allowlisted task-basis projects) |
| Applicability | `platform_mismatch:*`, version/condition mismatch | `checkApplicability` |
| Context knowledge | `context_fully_known`, `context_conflicted`, `context_outdated` | `ContextKnowledge.classify` |
| Lifecycle/eligibility/risk | `stale_lifecycle`, `ineligible`, `risk_blocked`, `expired`, `superseded` | KSC record attached to the fact |

If any fact in a group fails, the group is removed atomically; the system does not inject a truncated group. If all groups are removed, the decision becomes `abstain`. A change writes `knowledge_revalidated` with `dropped` and `remainingGroups`; no change writes nothing.

## 2. Why origin-scoped revisions matter

The live Topic and the Fact API registry can hold different revisions for the same URI. A single revision map caused the newer live Topic to be rejected by the older registry snapshot. The fix stores Topic revisions under `topic|<uri>` and Fact API revisions under `fact-api|<uri>`, so a stale registry cannot invalidate a newer Topic fact. This is tested by "source revisions are compared only within the same retrieval origin" in `test/unit/validity.test.mjs`.

## 3. Async late candidates and cache invalidation

- A late async candidate carries `apiGeneration`, `relationRevision`, `assertionRevision`, and `sourceRevision`. If the generation or revision changed while it was in flight, the validity gate rejects it instead of injecting a stale candidate.
- `FactApiClient.ensureReady()` caches health for `healthTtlMs` (default 60 s) and supports `force:true`; the live test "health is cached within the TTL" confirms one health request across two searches.
- A generation change calls `app.applyFactApiGeneration`, which removes prior Fact API facts and candidates and records the new generation.
- Cross-topic updates are covered by source revisions and by the Fact API resolve/current routes; the client never repairs a mismatched source.

## 4. Evidence

- Unit: "source and relation revision mismatches invalidate a cached candidate", "risk revision mismatch invalidates a cached candidate", "pre-step revalidation drops context-known, revoked-scope and inapplicable facts" — 13/13 in `test/unit/validity.test.mjs`.
- Integration: the app path runs `applyKnowledgeValidity` before context/Tier2 and `revalidateGroups` before injection; existing app tests cover shadow/active, expiry, compaction, persistence and feedback.
- Real DSH: session `session-302255ea-aa96-4eeb-83ed-adb08645abde` records `validityConditional=[{reason:"evidence_not_current"}]` for the selected v2 assertion. That is the gate marking weak evidence as conditional, not a claim that a concurrent mutation was observed.
- Real HTTP: `docs/evidence/KSC-V2-CLIENT-HTTP-1943-20261130.json` includes the health generation and relation revision used by the pass.

## 5. Honest limits

- No real concurrent generation/relation change was induced during a DSH step. The revalidation path is proven by unit and integration tests, not by a live race.
- The 1943 sample did not contain a current ineligible or risk-blocked assertion suitable for a positive live drop; current assertions were either eligible or conditional.
- Revalidation does not retract knowledge already persisted in earlier turns. It only prevents a stale candidate from being injected again; the design does not claim linearizable injection.
- The client cannot pin a global risk revision because the v2 health payload currently has no `risk_revision` field; it records `null` rather than inventing one.
