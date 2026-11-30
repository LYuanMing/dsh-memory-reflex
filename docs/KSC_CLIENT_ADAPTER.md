# KSC 1.0 客户端适配契约（Reflex 侧）

**状态**：Implemented / Tested / Isolated-Validated；已与 Memory Ops KSC 1.0 代码（Fact API v2、隔离 1946）联调；**Memory Ops KSC 仍为 IN_PROGRESS，不是正式生产交付**
**日期**：2026-11-30
**契约版本**：`ksc-1.0`（`core/ksc/contract.mjs`）
**边界**：Reflex 只消费 KSC 字段，不铸造权威身份，不写 Registry；缺字段时使用显式投影并标注来源，不伪装成官方 KSC。

## 1. 消费字段

| KSC 字段 | 必填 | Reflex 用途 | 缺失时行为 |
|---|---|---|---|
| `sourceFactUid` | 是 | 跨 Topic 去重、反馈 handoff | 拒绝为官方 KSC；本地投影用 `nativeId`/`id` |
| `knowledgeKey` | 是 | 已知知识/实体属性匹配 | 投影为 `null`，只走本地身份 |
| `assertionId` | 是 | 断言稳定身份 | 拒绝为官方 KSC |
| `assertionRevision` | 是 | pre-step 最终复核、缓存失效 | 不启用 revision 门 |
| `text` | 是 | 注入正文、语义判断 | 记 `malformed` |
| `lifecycle` | 是 | Knowledge Validity Gate 主状态 | 归一化为 `unknown`，默认条件化参考 |
| `sourceRevision` | 否 | 同一 source 的缓存失效 | 有 runtime 最新值且不一致则 `source_revision_mismatch` |
| `assertionType` | 否 | 元事实/历史提问过滤 | 走本地 `assertionType` |
| `conditions` | 否 | 适用性与条件标注 | 空数组 |
| `evidence` / `evidenceLevel` | 否 | 证据质量与条件化 | 弱证据转 conditional |
| `resolutionStatus` | 否 | retracted/invalid 硬拒 | unknown |
| `eligibility` | 否 | `eligible/conditional/ineligible`；ineligible 硬拒，conditional 条件化 | 不启用 |
| `riskOverlay` | 否 | block 拒绝，high 条件化 | 无风险层 |
| `supersession` | 否 | 当前问句拒绝旧事实；历史问句允许 | 不启用取代判断 |
| `registryGeneration` | 否 | 与当前 Fact API generation 比对 | 只按本地状态 |
| `snapshotStatus`/`corpusCompleteness` | 否 | v2 `requireCurrentSnapshot` 要求 snapshot current；`partial` 只记录/展示，不判失效 | 未接 |
| `relationRevision` | 否 | 关系更新失效 | v2 health/候选携带；有 runtime 最新值且不一致则 `relation_revision_mismatch` |
| `indexCheckpoint`/`semanticCheckpoint` | 否 | v2 health 返回 checkpoint，Reflex 记录并随候选透传 | 未接 |
| `corpusCompleteness` | 否 | 语料完整性提示 | 未接 |

## 2. 归一化与校验

`normalizeKscRecord(input)`：

- 接受 snake_case 别名（`source_fact_uid`、`knowledge_key`、`assertion_id`、`assertion_revision`、`registry_generation` 等）。
- lifecycle 可以是字符串或 `{status, validFrom, validUntil}`；状态统一小写。
- supersession 支持数组或 `{supersededBy, supersedes}`。
- `eligibility: null` 归一化为 `null`，不误判 false。
- 不补造必填字段；缺失保留 `null`。

`validateKscRecord(record)`：

- 必填字段存在且非空、枚举合法才返回 `{ok:true}`。
- 失败返回 `{ok:false, errors:[...]}`，调用方必须显式处理，不得当作有效知识。
- `KSC_REQUIRED_FIELDS = [sourceFactUid, knowledgeKey, assertionId, assertionRevision, text, lifecycle]`。

## 3. 来源区分

`kscFromFact(fact)` 的 `source` 取值：

- `fact-api-v2-assertion`：来自 Fact API v2 `/v2/assertions` 的隔离 KSC 断言，携带 assertion/lifecycle/eligibility/risk/source revision；仍不是生产 KSC。
- `fact-api-projection`：来自 Fact API v1 的本地投影，字段可能不全。
- `local-fact`：来自本地 Topic/实验 FactIndex 的投影。
- 若 `fact.ksc` 已是 Memory Ops 原始记录，优先使用并保留其 `source`；当前尚未有真实 Memory Ops 服务返回该字段。

**不得**把投影结果写回 Registry，也不得在报告中称为“Memory Ops 已交付”。

## 4. 消费流程与顺序

```text
Fact API / Topic candidates
  → kscFromFact (投影)
  → validityGate（失效/取代/资格/风险/generation/revision/validUntil）
  → necessity / grounding
  → Context Knowledge Awareness
  → Memory Gain / group selection
  → 依赖闭包
  → revalidateGroups（pre-step 最终复核）
  → injection transaction
```

顺序硬约束（m23354）：Knowledge Validity Gate 必须在 Necessity、Context Awareness、Memory Gain 之前。Reflex 在 `core/select/pipeline.mjs` 与 `core/runtime/app.mjs` 各执行一次：前者决定选择，后者保证上下文感知/Tier2 看不到已失效事实；最终注入前再 `revalidateGroups`。

## 5. 版本、缓存与失效

| 触发 | Reflex 行为 |
|---|---|
| `registryGeneration` 与当前 Fact API health generation 不一致 | 候选判 `invalid`，reason `generation_mismatch` |
| `assertionRevision` 与 runtime 记录不一致 | 判 `invalid`，reason `assertion_revision_mismatch` |
| `sourceRevision` 与同一 source 的 runtime 最新值不一致 | 判 `invalid`，reason `source_revision_mismatch` |
| `relationRevision` 与 runtime 最新关系版本不一致 | 判 `invalid`，reason `relation_revision_mismatch` |
| `lifecycle.validUntil` 过期 | 当前问句 `invalid`；历史问句 `historical` |
| `lifecycle` = superseded/retired/outdated/expired | 当前问句 `invalid`；历史问句 `historical` |
| `supersession.supersededBy` 非空 | 同上；跨 Topic 取代也按此失效，不要求旧 Topic SHA 变化 |
| `resolutionStatus` = retracted/invalid | 硬拒 |
| `eligibility=false` 或 `riskOverlay.level=block` | 硬拒 |
| `lifecycle` = unknown | 默认 `conditional` 并加“当前有效性未记录”标记；可配 `unknownPolicy=abstain` |
| 弱证据（unverified/assumption/inference） | `conditional` 并加“证据等级不足”标记 |
| `riskOverlay.level` = high/critical | `conditional` 并加“风险标记较高”标记 |

缓存：

- Fact API health 按 `retrieval.factApi.healthTtlMs` 缓存；generation 门禁二次校验。
- `state.factApiGeneration` 变化时清除 fact-api 来源候选、图节点并记录 `fact_api_generation_changed`（D-079）。
- 已持久化注入不假定可撤回；若后续被取代，只能显式纠正/标注，不能静默删除历史上下文。

## 6. 历史查询与 unknown

- `isHistoricalQuery` 覆盖“历史/以前/曾经/过去/旧版本/当时的/旧值/沿革”等。
- 历史查询允许 `historical` 状态事实进入上下文，并带“历史记录：不是当前有效知识”标记。
- `unknown` 既不是 current，也不是一律拒绝：默认条件化参考；严格配置可弃权；报告必须写明使用哪种策略。
- 只召回旧事实时，Reflex 通过 Fact API `resolve`/搜索寻找当前适用后继；找不到则弃权或明确条件化，不把旧值冒充当前值。

## 7. Memory Ops 隔离联调状态

2026-11-30 已用 Memory Ops 的 KSC 代码构建隔离快照，并通过 Fact API v2（127.0.0.1:1946，只读）完成客户端联调：

1. **KSC 记录端点**：`/v2/assertions`、`/v2/assertions/{id}`、`/v2/assertions/current`、`/v2/assertions/history` 可用；Reflex 用 `assertionToFact` 消费，不再只依赖 `semantics` 投影。
2. **lifecycle/supersession/eligibility/risk**：断言记录返回 `lifecycle_status`、`eligibility.status`、`resolution_status`、`successor`、`risk.blocked_for_current`；Reflex 已接入有效性门禁。
3. **relation revision / checkpoint**：health 返回 `relation_revision` 与 `semantic_checkpoint`；Reflex 记录并透传，但尚未做 checkpoint 差异门禁。
4. **corpus completeness**：health 返回 `partial`；Reflex 记录/展示，不把 partial 当知识不存在，也不当失效依据。
5. **反馈写回**：仍未交付；`reflex-feedback-v1` 只落本地审计。
6. **生产权威**：Memory Ops KSC 状态 IN_PROGRESS，1946 是隔离服务；不得把隔离结果称为生产集成或生产 KSC 交付。

## 8. 测试

- `test/unit/ksc-contract.test.mjs` 5/5：必填、别名、null eligibility、非法枚举、投影来源。
- `test/unit/validity.test.mjs` 10/10：ineligible、revoked/retracted、superseded 当前/历史、validUntil、generation/revision mismatch、unknown 条件化、block 风险。
- `test/integration/fact-api-ksc-live.test.mjs` 2/2（需隔离 1945）：真实 `semantics` 投影、KSC 投影可 validate、resolve 身份。
- `test/unit/fact-api-v2.test.mjs` 8/8：assertion 投影、scope、conditional/ineligible、v2 status 过滤、stale snapshot、generation mismatch。
- `test/integration/fact-api-v2-live.test.mjs` 4/4（需隔离 1946）：v2 health、assertions 搜索、current by knowledge_key、relations/risk。
- `test/unit/router-inline.test.mjs` 3/3：`find(read_content)` 内联正文、无内容回退 read、scope 校验。
- 全量测试：401 / 386 pass / 15 skipped（标准，`tests-full-20261130bs.txt`）；401/401（live，`tests-full-20261130bt.txt`）。

## 9. 限制

- 已与 Memory Ops KSC **隔离**联调，但 Memory Ops KSC 仍 IN_PROGRESS，不是正式生产服务；本契约是 Reflex 消费侧约定，不是双方签署的最终协议。
- `relationRevision` 已透传并参与失效判断；`semanticCheckpoint` 只记录，未做差异门禁；`corpusCompleteness=partial` 只提示，不判失效。
- v2 搜索是词项计数（claim/quote/知识键的 bigram），不是完整语义检索；不能用它单独评价检索质量。
- 生产 Active/Tier2 仍关闭；本适配不改变发布状态。
