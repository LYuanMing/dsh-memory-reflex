# KSC V2 Client Integration Report

**Status**: Implemented / Tested / Isolated-Validated. Production Fact API, Active, and Tier2 remain off.
**Date**: 2026-11-30
**Scope**: Reflex-side consumption of Memory Ops KSC 1.0 / `fact-api-v2`; not a Memory Ops implementation report.
**Code**: `core/retrieval/fact-api.mjs`, `core/ksc/contract.mjs`, `core/select/validity.mjs`, `core/runtime/app.mjs`, `core/config/schema.mjs`
**Evidence**: `docs/evidence/KSC-V2-CLIENT-HTTP-1943-20261130.json`, `docs/evidence/KSC-V2-REAL-DSH-20261130.json`, `docs/evidence/KSC-V2-REAL-DSH-decisions-20261130.jsonl`, `docs/evidence/tests-full-20261130bu.txt`, `docs/evidence/tests-full-20261130bv.txt`

## 1. Conclusion

Reflex now speaks `fact-api-v2` over real HTTP by default. The client requests and consumes assertion search, current resolution, history, successor resolution, eligibility, relations, risk, and generation/health. The v1 shape remains an explicit compatibility path (`apiVersion: "v1"`), and v1 missing validity capabilities is logged as a degradation rather than silently treated as v2.

The isolated endpoint `http://127.0.0.1:1943` served generation `gen-b80ea15824c5a742e64ac8b6` with `fact-api-v2`, `snapshot_status=current`, `corpus_completeness=partial`, `relation_revision=1`, 11,148 assertions, 367 topics, and `read_only=true`. All eight probed v2 routes returned HTTP 200.

A real headless DSH shadow session selected a v2 assertion for injection. With `maxTopics=1`, the Topic path returned `dsh-runtime-and-mcp.md`; the assertion's source topic `context-notes.md` was not in the Topic Top-1. The v2 assertion `asrt-3be237853d0e0d3e1808` (local `F061`, lifecycle `current`, eligibility `eligible`) became the selected fact: 173 framed tokens, step 2, with no new user input and no active memory-tool call. This is the first clean v2-only selection in the project; the earlier `maxTopics=5` run selected a Topic-derived duplicate and is retained only as history.

This does **not** prove task success, production KSC quality, or a production-ready Fact API. The LLM was a mock, the corpus is an isolated snapshot, and the v2 search layer is lexical, not semantic.

## 2. Client Contract

| Capability | Client method | Route | Real 1943 result |
|---|---|---|---|
| Health / generation | `ensureReady()` | `GET /v2/health` | 200, 202 ms |
| Assertion search | `searchFacts({query,limit})` | `GET /v2/assertions?q=&limit=&topic_prefix=`（不过滤 lifecycle） | 200, 233 ms, 2 facts for `max_concurrent` |
| Assertion by id | `assertionById(id)` | `GET /v2/assertions/{id}` | 200, 159 ms |
| Current by knowledge key | `assertionCurrent(key)` | `GET /v2/assertions/current` | 200, 318 ms |
| History | `assertionHistory(id)` | `GET /v2/assertions/history` | 200, 109 ms, 2 revisions |
| Relations | `assertionRelations(id)` | `GET /v2/assertions/relations` | 200, 112 ms |
| Risk | `assertionRisk(id)` | `GET /v2/assertions/risk` | 200, 108 ms |
| Eligibility | `assertionEligibility(id)` | `GET /v2/eligibility` | 200, 166 ms |
| Successor | `successorFor(assertion)` | `GET /v2/assertions/{successorId}` | mechanism covered by fixture; live relation was `relation_incomplete` |

`ensureReady()` enforces `schema_version=fact-api-v2`, `snapshot_status=current`, `registry.ok=true`, `read_only=true`, and an optional pinned `registry_generation`. Health is cached for `healthTtlMs` (default 60 s). The cached capability object exposes `assertionSearch`, `currentResolution`, `history`, `successor`, `eligibility`, `relations`, `risk`, and `knowledgeValidity`.

`assertionToFact()` preserves `assertion_id`, `assertion_revision`, `source_facts`, `lifecycle_status`, `eligibility.status`, `risk`, `supersession`, `knowledge_key`, `registry_generation`, `relation_revision`, and `corpus_completeness` in `fact.ksc`. The validity gate, not the converter, decides usability. Conditional eligibility is kept as `eligibilityStatus="conditional"`; it is not flattened into a boolean and is not treated as a current value.

Search does not send `status=current`. On the real KSC snapshot, unknown/conditional assertions dominate; filtering to current at retrieval made 22 of 23 otherwise-retrievable expected facts invisible before the validity gate could classify them. The client now retrieves all lifecycle states and leaves current/historical/conditional/ineligible decisions to `assessKnowledgeValidity`. This does not treat unknown as current: unknown facts remain `lifecycleStatus="unknown"` and are injected with conditional markers only when the task does not require a confirmed current value.

## 3. Three Validation Groups

### A. Fixed contract fixtures

`test/fixtures/ksc-v2/responses.json` plus `test/contract/ksc-v2-fixtures.test.mjs` (5/5 pass) exercise health caching, assertion conversion, history, current, relations, risk, eligibility, conditional eligibility, and successor resolution (including a null successor that previously crashed). This is a fixture test, not live evidence.

### B. Real isolated KSC v2 service

`test/integration/fact-api-v2-live.test.mjs` (7/7 pass with `FACT_API_V2_LIVE=1`, base URL 1943) covers health, assertion search, current resolution, relations, risk, history, eligibility, health TTL caching, and explicit successor behavior. `test/integration/fact-api-ksc-live.test.mjs` (2/2) covers the Memory Ops semantics projection and identity resolution. `probe/ksc-v2-client-trace.mjs` records the actual request/response pairs and durations in `KSC-V2-CLIENT-HTTP-1943-20261130.json`.

### C. Real isolated DSH execution

Session `session-302255ea-aa96-4eeb-83ed-adb08645abde`, headless DSH 0.2.2-rc.3, mock LLM, `mode=shadow`, `maxTopics=1`, `factApi.apiVersion=v2`, `factApi.baseUrl=http://127.0.0.1:1943`, scope `viking://user/admin/memories/topics/openviking/`. Prompt: `max_concurrent 的默认值是多少？`.

Observed sequence:

1. Step 1: no candidates; need `need-4bb33260-544c-43e5-bb1b-1fcbdf214f67` admitted (`knowledge`, `parameter`, focus `max_concurrent`).
2. Async recall completed in 518 ms with 10 facts: Topic Top-1 plus v2 assertion search (`fact_api_query returned 2`).
3. Ranking placed `asrt-3be237853d0e0d3e1808` first (score 0.698737; entity 1, grounded 1, binding 0.64, atomicity 1).
4. Step 2: shadow decision injects the assertion, 173 tokens, `validityConditional=[{reason:"evidence_not_current"}]`; the block says "知识有效性：证据等级不足：作为条件化参考，使用前需核验".
5. Step 3: `needs=[]`, `known=1`, no duplicate injection.

The selected v2 assertion's source is `context-notes.md`, which was absent from Topic Top-1. This is why the case is evidence for the Fact API path rather than a Topic duplicate.

An additional isolated active pair (`KSC-V2-REAL-ACTIVE-DELIVERY-20261130.json`) confirmed persisted delivery in a two-step turn: `session-1a660dbc-4c2c-4871-91c7-e83c9ebde038`, v2 returned 2, recall ready in 628 ms, injection seq 25, 173 tokens, ledger `txn-65138b4d…`. The paired one-step turn (`session-bb405cfe-5185-404b-8aa8-173640fbb966`) received no injection because the model ended the turn after step 1; async candidates only reach a following pre-step. This is a delivery-window limitation, not a v2 client failure.

### D. Joint frozen KSC scenarios (consumer side)

Memory Ops' frozen synthetic dataset (`memory_ops/tests/ksc_eval/dataset.json`, 33 scenarios T01-T33) is the joint contract fixture. `eval/joint-ksc-consumer.mjs` consumes the consumption-side scenarios **T14, T16, T18, T20, T22, T25, T30, T31, T33** through `assertionToFact` and `assessKnowledgeValidity`; it does not call a live service and does not treat the dataset as production data.

Result: **93/93 checks pass** across 9 scenarios (`eval/results/joint-ksc-consumer-20261130.json`). Covered:

- stale anchor (`superseded`) is never valid, while the successor resolves valid;
- `identity_ambiguous` and `relation_incomplete` anchors are not promoted to current;
- cross-scope successor is rejected with `scope_mismatch`;
- generation mismatch is rejected while the pinned generation is accepted;
- eligibility `eligible|conditional|ineligible`, lifecycle and resolution status survive conversion unchanged.

Reference point: Memory Ops' own `reference` adapter on the same frozen dataset reports 162/162 checks and 1.0 on its control metrics (`_work/ksc-eval/results-joint/reference.result.json`). That adapter is a calibration control, not production KSC; the two results are complementary (backend reference vs Reflex consumer), not two independent quality proofs.

## 4. Bugs Found and Fixed

| Bug | Impact | Fix |
|---|---|---|
| `successorFor(null)` dereferenced `null.assertion_id` | client crash on an assertion without successor | null guard; fixture test added |
| `assertionToFact` did not expose `semantics.owners` / `knownFields` | KSC live semantics projection test failed; downstream owner binding lost | compute `factSemantics(fact)` after conversion |
| v1 records without lifecycle defaulted to `current` | missing lifecycle could masquerade as current knowledge | default `unknown`; explicit v1 degradation log |
| v2 was implemented but client default remained v1 | real HTTP still hit v1 routes | default `apiVersion="v2"`; v1 pinned explicitly in v1 tests |

## 5. Honest Limits

- The 1943 KSC snapshot is `corpus_completeness=partial`; 367 topics / 11,148 assertions are not a production-complete corpus.
- v2 search is lexical over a short assertion text projection. `max_concurrent` returns 2 results, but `scoreThreshold`, `topK`, `captureToolMaxChars`, and `recallMaxTokens` return 0 even with a raw query. This is a backend indexing/retrieval limitation, not a Reflex ranking result.
- Health has no global `risk_revision`; the client records `null` and cannot pin a risk revision from health.
- The superseded sample in 1943 had `superseded_by=[]` and `resolution_status=relation_incomplete`; live successor resolution could not be positively demonstrated. The fixture covers the client branch; the backend relation gap remains.
- The LLM was a mock. No Task Success or real decision-benefit claim is made.
- The joint T14/T16/T18/T20/T22/T25/T30/T31/T33 check is a frozen-fixture consumer check, not a live KSC service run; it verifies preservation/gating, not backend resolution quality.
- Production `factApi` remains disabled; 1941 was not switched; no production Active or Tier2 was enabled.
