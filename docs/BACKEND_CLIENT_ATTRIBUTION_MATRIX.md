# BACKEND_CLIENT_ATTRIBUTION_MATRIX

**Status**: Diagnostic matrix for the KSC v2 integration. Not a production quality report.
**Date**: 2026-11-30
**Rule**: An empty or poor result is attributed to the backend only when the client request was valid and the backend response was observed; a client-side crash or shape loss is attributed to the client. Mixed cases are marked "both" with the primary cause first.

| ID | Observation | Backend issue | Client issue | Attribution | Evidence |
|---|---|---|---|---|---|
| B-01 | `/v2/assertions?q=scoreThreshold` returns 0 | assertion text index omits `source_facts[].original_text`; only claim/key/type/topic/conditions are indexed | none: raw and buildQuery both sent valid requests | backend (primary) | `eval/results/ksc-v2-retrieval-20261130.json`; direct query test |
| B-02 | `topK`, `captureToolMaxChars`, `recallMaxTokens` return 0 | same lexical index gap | none | backend (primary) | direct client test, 2026-11-30 |
| B-03 | `max_concurrent` returns 2 assertions | works | works: v2 route and conversion | both (positive control) | `KSC-V2-CLIENT-HTTP-1943-20261130.json` |
| B-04 | v2 health has no global `risk_revision` | health schema omits it | client records `null`; does not invent a revision | backend | `KSC-V2-CLIENT-HTTP-1943-20261130.json` summary |
| B-05 | superseded assertion has `superseded_by=[]`, `resolution_status=relation_incomplete` | relation/successor link absent | `successorFor` returns null; no fabricated successor | backend | live assertion `asrt-0f4c2aa3fd1406c72d65` |
| B-06 | `/v1/facts` timed out under parallel full-suite load | v1 route latency on the large 1943 snapshot | test timeout raised to 15 s; no production timeout change | backend (primary) | `tests-full-20261130bv.txt` |
| C-01 | v2 methods existed but real HTTP still hit v1 | none | default `apiVersion` was `v1` | client | fixed: default `v2`; v1 pinned explicitly |
| C-02 | `successorFor(null)` crashed with `Cannot read properties of null` | none | null dereference in `successor.assertion_id` | client | fixture test; fixed |
| C-03 | KSC semantics projection lacked `owners`/`knownFields` | none | `assertionToFact` built a partial semantics object | client | `factSemantics(fact)`; KSC live test 2/2 |
| C-04 | v1 record without lifecycle was labeled `current` | none | default lifecycle was `current` | client | fixed to `unknown`; explicit v1 degradation log |
| C-05 | `assertionToFact` returned `{ok,fact}` from `successorFor` | none | return shape inconsistent with other methods | client | fixed to return the fact or null |
| M-01 | v2 selected assertion from `context-notes.md` while Topic Top-1 was `dsh-runtime-and-mcp.md` | backend search returned the assertion, but only for the ASCII key | selector used the v2 fact correctly | both (positive) | `KSC-V2-REAL-DSH-20261130.json` |
| M-02 | selected assertion was conditional (`evidence_not_current`) | backend evidence level is `user_reported`, not verified | gate correctly marked conditional; not a client failure | both (expected) | session `session-302255ea-aa96-4eeb-83ed-adb08645abde` |
| M-03 | v2 snapshot `corpus_completeness=partial` | 3 topics added after the registry build; not covered | client records partial and continues; no claim of completeness | backend (data) | 1943 health |
| M-04 | live successor resolution could not be positively exercised | relation incomplete in the sample | fixture covers the client branch | backend (primary) | fixture 5/5; live 7/7 |

## Conclusion

The dominant limitation is backend retrieval quality: the v2 assertion index does not index original Topic text, so Chinese natural-language questions and most config keys return 0. Reflex-side bugs found in this round were real (v1 default, null successor, partial semantics, lifecycle default) and are fixed with tests. The successful `max_concurrent` case proves the client can consume a real v2 assertion and carry it through selection, validity marking, and the pre-step decision, but it does not prove general v2 recall or production task benefit.

Production `factApi` remains disabled; no 1941 switch, no Active, no Tier2.

- relation_revision 固定但语义变化（D-139）：同一 Topic 内容的 ksc3/ksc2 都 relation_revision=1；ksc3 旧 900 有 superseded_by=[300]，ksc2 为空；risk_revision 0→1、generation 不同。Reflex 以 generation 为边界（D-138），不能只信 relation_revision。证据 `docs/evidence/BACKEND-VERSION-GUARANTEE-20261201.json`。


## 2026-12-01 理想 vs 真实后端归因运行

| 观察 | 后端 | 客户端/Reflex | 归因 | 证据 |
|---|---|---|---|---|
| 真实 `/v2/assertions` top64 仅 1/41 正例带回期望事实 | 词项索引不覆盖原 Topic 正文 | 请求合法；1 条候选被正确注入 | backend（primary） | `eval/results/ksc-attribution-20261201.json` |
| 4/41 正例按 `sourceUri+nativeId` 解析 404 | KSC 快照缺 `legacy-events-20261127.md`/`context-notes.md` 的 local fact，corpus_completeness=partial | 无客户端异常 | backend（data） | 同上 |
| 2/41 精确断言 `assertion_type=hypothesis` 被 grounding 拒绝 | KSC 把决策事实分类为 hypothesis | `non_assertion_fact` 是保守门禁，不是选择错误 | backend（semantic projection） | V2-P056/P060 |
| 37 条精确断言全是 unknown/conditional，35 条在非当前问句下可注入 | KSC 生命周期/资格未完成 | 未把 unknown 当 current；无 invalid | both（expected） | `purpose-eligibility-20261201.json` |
| 59 个负例 52 个因后端空结果弃权 | 检索为空 | 弃权不能算 Reflex 正确率 | backend（primary） | 同上 |

结论：真实 KSC 路径的检索损失远大于 Reflex 选择损失；Reflex 的独立缺陷是局部 fact 的 `eligibilityStatus` 未投影，已修复。生产 `factApi` 仍未切换。
