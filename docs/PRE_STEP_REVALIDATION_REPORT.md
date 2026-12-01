# Pre-Step Revalidation Report

**Status**: Implemented / Tested (unit and integration paths); real concurrent mutation not induced.
**Date**: 2026-11-30
**Code**: `core/select/validity.mjs` (`assessKnowledgeValidity`, `revalidateGroups`), `core/runtime/app.mjs` (`applyKnowledgeValidity`, pre-step `revalidateGroups`), `core/retrieval/fact-api.mjs` (`ensureReady`, `searchFacts`, revision fields)
**Tests**: `test/unit/validity.test.mjs` 21/21, `test/integration/app.test.mjs` 45/45, `test/integration/fact-api-v2-live.test.mjs` 7/7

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
- **2026-12-01 revision refresh**: a cached relation/risk revision is not treated as a guarantee. If the open needs have candidates carrying KSC `relationRevision` or `riskRevision`, `app.refreshBackendRevisions()` forces `ensureReady({force:true})` immediately before the final validity pass, updates `state.relationRevision` and `state.factApiRiskRevision`, and logs `fact_api_revision_refresh`; a 1 s floor prevents duplicate health reads in the same step. If the read fails, `state.revisionUnverified=true`, and `assessKnowledgeValidity` rejects revision-bearing KSC facts with `revision_unverified`; facts without KSC revisions are unaffected. This closes the case where the health cache still holds revision 1 while the backend has moved on, but it is a recheck, not a linearizability guarantee.
- **Revision 0**: the previous truthiness checks silently skipped `riskRevision: 0`. The comparison now uses `!== null`, so 0 is a first-class revision.
- **Missing counter**: if the fact carries a KSC `relationRevision`/`riskRevision` but the backend health omits the corresponding counter, `refreshBackendRevisions` sets `relationRevisionUnverified`/`riskRevisionUnverified`; the validity gate then keeps the fact as `conditional` with reason `relation_revision_unverified` or `risk_revision_unverified` (or rejects it when `allowConditional=false`). An absent counter is no longer silently treated as "nothing changed".

## 4. Evidence

- Unit: "source and relation revision mismatches invalidate a cached candidate", "risk revision mismatch invalidates a cached candidate", "risk revision zero is compared, not skipped as falsy", "a failed backend revision refresh rejects revision-bearing KSC facts", "a missing backend counter degrades revision-bearing facts to conditional", "pre-step revalidation drops context-known, revoked-scope and inapplicable facts" — 21/21 in `test/unit/validity.test.mjs`.
- Integration: the app path runs `applyKnowledgeValidity` before context/Tier2, `refreshBackendRevisions` before the final pass, and `revalidateGroups` before injection. The new test "pre-step revalidation refreshes backend revisions and fails closed on error" covers a successful forced health read (revision 1→2, risk 0→3) and a failed read setting `revisionUnverified`; the app suite is 45/45. Existing app tests also cover shadow/active, expiry, compaction, persistence and feedback.
- Real DSH: session `session-302255ea-aa96-4eeb-83ed-adb08645abde` records `validityConditional=[{reason:"evidence_not_current"}]` for the selected v2 assertion. That is the gate marking weak evidence as conditional, not a claim that a concurrent mutation was observed.
- Real HTTP: `docs/evidence/KSC-V2-CLIENT-HTTP-1943-20261130.json` includes the health generation and relation revision used by the pass.
- Real DSH revision refresh (2026-12-01 04:47Z): `session-3723d72d-5552-412d-9665-034350fda006` (same P036 fixture, Fact API 1949). Step 2 log `fact_api_revision_refresh {relationRevision:1, riskRevision:0, generation:"gen-0273581a2da4ac940277ab03"}`; old Topic 900 was dropped by `knowledge_validity` as `ineligible`; the ledger has one injection, `asrt-ae7693939f9fa04dead1` / `Ollama 服务端 timeout=300 秒。`, 161 tokens; the surface block contains the conditional marker and no 900. This proves the forced health call and revision 0 handling in a real process, but the backend revision did not change during the run. Evidence: `docs/evidence/PRE-STEP-REVISION-REFRESH-REAL-20261201.json`.

## 5. Honest limits

- No real concurrent generation/relation change was induced during a DSH step. The live 04:47Z run proves the forced health call, revision 0 handling and the P036 drop, but not a live race; the race path is proven by unit and integration tests.
- The 1943 sample did not contain a current ineligible or risk-blocked assertion suitable for a positive live drop; current assertions were either eligible or conditional.
- Revalidation does not retract knowledge already persisted in earlier turns. It only prevents a stale candidate from being injected again; the design does not claim linearizable injection.
- The forced health read is bounded to one per second and only runs when open needs have revision-bearing KSC candidates. It is not a subscribe/push mechanism: a relation or risk change between the read and the persisted injection is still possible, and the design does not claim linearizable injection.
- `riskRevision` is only compared when both the fact and the current runtime expose a revision. The isolated 1946 health exposes `risk_revision: 0`; a v2 server that omits the field now degrades the fact to a conditional reference (`risk_revision_unverified`), so the gap is surfaced rather than treated as "no risk".
- The 1 s floor and the refresh itself are unit/integration-tested; no live concurrent relation/risk mutation was induced during a DSH step in this round.


## 6. Registry Generation 切换（2026-12-01，m31928）

`relation_revision`/`risk_revision` 只覆盖关系与风险维度；注册表重建后 generation 会变而计数器可能不变。pre-step 的强制 health 现在同时比较 generation：若 `state.factApiGeneration` 已有旧值且不同，`applyFactApiGeneration` 立即删除旧 `fact-api` facts、候选和图中节点，并写 `fact_api_generation_changed`；本步后续选择只能使用新 generation 的召回或弃权。

- 测试：`test/integration/app.test.mjs` 新增 generation 切换用例（旧候选与 facts 被清除，46/46）。
- 证据：标准 479 tests / 461 pass + 18 skipped（`docs/evidence/tests-full-20261201bp.txt`，SHA256 2175195f…bf49）；full live 479/479（`docs/evidence/tests-full-20261201bq.txt`，SHA256 193903ab…3454）。
- 限制：只处理 pre-step 读取时切换；读取后到落盘之间的并发窗口仍存在，不宣称线性一致；没有真实 DSH 竞态样本。


### 6.1 真实 DSH generation 切换（session-7ec84ef2）

2026-12-01 用隔离 P036 fixture 做真实 headless DSH active 会话 `session-7ec84ef2-e348-4ad5-b8f5-026e183ab9f4`：Fact API A 先服务 `ksc3`（generation gen-027…），step1 pre-step 记录 generation A、2 个候选；模型调用一次 `pwsh` 工具（`Start-Sleep -Seconds 25`），外部 PowerShell job 在工具执行期间核验命令行后停止 A 并用同一 1949 端口启动 `ksc2`（generation gen-a310…）。step2 pre-step 的强制 health 看到 generation 变化，记录 `fact_api_generation_changed {previous: gen-027…, generation: gen-a310…, removedFacts: 1}`，`fact_api_revision_refresh` 的 `generationChanged:true`，两个 need 的候选都清空，decision=abstain/no_candidates，无注入、无 ledger。

- 8/8 机器检查：step1 观察到 A、step2 观察到 B、记录切换、移除旧候选、step1 有候选、step2 候选清空、step2 no_candidates 弃权、无注入。
- 证据：`docs/evidence/PRE-STEP-GENERATION-SWITCH-REAL-20261201.json`（3,348 B，SHA256 63f739f6a59fd7e0d7057ad61ccbb854f6c88585c5e1efa1c2196cd5cad6d214）；探针 `probe/reflex-generation-switch.patch.yml`。
- 限制：单会话、mock LLM、工具只是 sleep，后端由外部 job 交换；这是 fail-closed 观测，不是 Task Success；不证明线性一致，只证明 pre-step 读取时能识别 generation 边界并清旧候选。


### 2.1 后端版本保证不足的实测（m31928）

同一 Topic 内容分别构建 `ksc3`（committed relation）与 `ksc2`（confirmed not committed）：两者 `relation_revision` 均为 1，但 `risk_revision` 0→1、`generation` 不同。ksc3 的旧 900 resolve 带 `superseded_by=[asrt-ae769…]`，ksc2 的旧 900 仍 superseded 但 `superseded_by=[]`；`current` 都返回 300（unknown/conditional）。

结论：不能只靠 `relation_revision` 判断关系语义是否变化；Reflex 以 `generation` 为注册表边界（D-138），真实 DSH 会话 session-7ec84ef2 已在 step2 清除旧候选。`risk_revision` 是独立计数器，也不能替代全局版本。

- 证据：`docs/evidence/BACKEND-VERSION-GUARANTEE-20261201.json`（3,020 B，SHA256 89e5502271354116602fc466c433778b0e7bec93f92700f5823d6a2d6ef7818e），8/8 结构检查。
- 限制：合成 fixture，同一 registry index；不证明所有版本变化可见，也不消除非线性一致窗口。


### 6.2 异步召回跨 generation（集成测试）

异步 onReady 在合并前读取当前 generation，先清旧 fact-api 候选，再丢弃 `apiGeneration` 不匹配的 extra facts，写 `fact_api_stale_candidates_dropped`。新增 app 集成用例：预置 gen-a 候选/fact，回调返回 gen-a，health 已为 gen-b；断言候选清空、state 变 gen-b、日志 dropped=1。app 集成 47/47；标准 480 / 462 pass + 18 skipped，full live 480/480。

- 限制：fake 调度器直接触发 onReady，不是真实网络竞态样本。D-140。


### 6.3 已注入历史被纠正与重复抑制（真机，2026-12-01）

旧 300 注入后，后端把同一 knowledge key 纠正为 500。首次尝试时，候选 500 的 nativeId 仍是 F001，旧 `isKnown` 按 nativeId 判定已注入，纠正被丢弃；修复为优先 factUid、nativeId 回退必须比较 statement。修复后同会话 turn5 注入 500；随后从 session surface 恢复注入时只解析 F 编号、statement 为空，又重复注入 500；修复 `recover.mjs` 解析事实行 statement、`persistence.mjs` 保存 factUid/revision 后，turn8 候选 500 判 `already_injected`、`need_satisfied_by_existing_context`，无新 ledger。

- 会话：`session-fc061bd0-fdc5-4d27-8ace-9ed4c3aa1103`；6/6 检查。
- 证据：`docs/evidence/INJECTED-HISTORY-CORRECTION-REAL-20261201.json`（4,048 B，SHA256 519fdbf680e4e5e40820f536aaaf7abe69dad288094af6df38ed32e846bc0054）；D-141。
- 限制：同一会话跨多个代码版本，不是受控 A/B；旧 300 文本已持久化，不能撤回；mock LLM、合成 fixture。

## 7. 响应代际绑定（D-143）

- 健康检查有 60 s 缓存，但 KSC v2 的每个响应都带 `registry_generation`/`snapshot_status`。旧实现只信缓存健康结果，服务端在 TTL 内换代时会把新代际事实标成旧代际，或让 pinned generation 错误通过。
- 现在 `toFactsV2` 绑定响应代际：缓存代际 ≠ 响应代际 → `fact_api_generation_changed`；pinned 代际 ≠ 响应代际 → `fact_api_generation_mismatch`；响应 snapshot 非 current → `fact_api_not_ready`。转换使用响应代际。
- 失败由 candidate 路径捕获并降级 Topic；pre-step 的强制 health 继续负责清旧候选和更新 `state.factApiGeneration`。这是响应级校验，不是服务端线性一致保证。
- 验证：`test/unit/fact-api-v2.test.mjs` 14/14；标准 488 / 470 pass + 18 skipped；full live 488/488。
- 进程级验证：`eval/verify-generation-cache.mjs` 在 1949 上以 ksc3 预热客户端健康缓存，停服换 ksc2 后同一客户端查询抛出 `fact_api_generation_changed`（expected gen-027…、actual gen-a310…），未返回事实。证据 `docs/evidence/GENERATION-CACHE-REAL-20261201.json`。
