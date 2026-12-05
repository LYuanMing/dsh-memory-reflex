# P0 Session Knowledge State 实现（P0_SESSION_KNOWLEDGE_STATE_IMPLEMENTATION）

- 日期：2026-12-05
- 仓库：`D:/OpenVikingData/dsh-memory-reflex`
- 基线：`2ad8d3e`
- 状态：隔离实现完成，默认关闭；2026-12-05 完成有限 P0 收尾；生产仍 `mode=shadow`，P0 未启用
- 依据：用户 m51734 的 Phase 1 裁决、m52311 的 P0 收尾裁决与 P0 授权
- 收尾后的最终验收状态以 `P0_CLOSURE_REPORT.md` 为准；本文档同步关键实现事实

## 1. 范围

P0 只解决一个问题：**同一 Session 中，某条已注入的断言现在是否仍在有效上下文里，因而是否应抑制重复注入。**

不包含：

- Initial Recall 同步预算（P1）；
- 有限动态激活池（P1）；
- 双向潜在 Need（P2）；
- Knowledge Delta、完整语义增益、可靠性/适用性扩展（P3）；
- 真实请求级 verified 观测（P0.6 只做可行性，未执行）；
- 生产 Active/Tier2、工具 suspend/resume、runtime 修改。

## 2. 设计

### 2.1 三个正交概念

| 概念 | 含义 | P0 取值 |
| --- | --- | --- |
| 语义覆盖 coverage | 当前上下文是否包含该命题及必要限定 | `fully_known` / `partially_known` / `condition_missing` / `evidence_insufficient` / `conflicted` / `outdated` / `visibility_unknown` / `unknown` |
| 请求证据 requestEvidence | 判断所依据的证据等级 | `surface_inferred` / `unverified`；`verified` 仅隔离观测显式提供 |
| 事务状态 | prepared / submitted / persisted | 复用现有 transaction/ledger |

`coverage=fully_known` 不要求 `requestEvidence=verified`。生产运行允许 `fully_known + surface_inferred`；报告必须写成 inferred，不得写成 verified。

### 2.2 规范身份

`core/facts/identity.mjs` 新增：

- `canonicalSourceUri(fact)`：只接受显式 `sourceUri` / `documentUri` / `topicUri` / `uri`；`scopeUri` 是范围，不是具体来源，单独存在时保持 unbound；显式来源等于 scope 或只是 scope 的目录前缀时也保持 unbound；
- `statementHash(statement)`：规范化文本的 sha1 前 20 位；
- `canonicalAssertionKey(fact)`：assertionId > factUid > nativeId > id，但所有分支都绑定完整 source URI 与 statementHash；
- `candidateFactKey(fact)`：候选/选择/格式化的统一 key。

关键规则：

1. revision 不进入覆盖 key；同一语句的 revision 变化不重复注入。
2. 局部 F001 只在同一 source URI 与同一 statement 下等价；两个 Topic 的 F001 不是同一断言。
3. 一个 factUid 可包含多个 assertion；factUid 相同不能证明第二个语句已覆盖。
4. 来源 URI 缺失时只能做保守候选比较，不能据此合并两个未知来源。

### 2.3 SessionKnowledge

`core/state/session-knowledge.mjs`：

```js
new SessionKnowledge({ sessionId, maxRecords = 256, requestEvidence = "surface_inferred", pressureUnknownRatio = 0.85 })
```

| 方法 | 行为 |
| --- | --- |
| `add(record, facts, meta)` | 按 canonical key 插入/替换；保留 needIds；超过 maxRecords 淘汰最旧 |
| `hydrate(records)` | 从 ledger/injections/shadowInjections 恢复；compacted 记录写 tombstone |
| `markCompacted(startSeq, endSeq, epoch)` | 区间内记录 visible=false，coverage=visibility_unknown |
| `assess(fact,{pressureRatio,contextKnowledge})` | 返回 known/coverage/reason/key/entry/changes；可借助确定性有效上下文恢复或否定账本判断 |
| `isKnown(fact,options)` | assess().known |
| `coverageOf(fact)` | assess().coverage |
| `summary()` | records、uniqueAssertions、fully_known、visibility_unknown、requestEvidence 分布 |

判定顺序：

1. 无身份 → `unknown/no_identity`；
2. 压力达到阈值 → 先查有效上下文；上下文可证明完整覆盖才 known，否则 `visibility_unknown/context_pressure`；
3. 不在账本 → 上下文可证明才 known（source=`effective_context`）；曾被淘汰则 `visibility_unknown/ledger_evicted`；否则 `unknown/not_in_session_ledger`；
4. requestEvidence=unverified、不可见或已压缩 → 上下文可恢复才 known，否则 `visibility_unknown/not_currently_visible`；
5. statement 不一致 → 进入语义比较；
6. canonical key 相同但条件、例外、证据等级、生命周期等实质变化 → `condition_missing` / `partially_known` / `evidence_insufficient` / `outdated`，不返回 fully_known；
7. 语义未变且上下文无负状态 → `fully_known/visible_exact_assertion`。

### 2.4 Shadow 隔离

- 真实 `state.sessionKnowledge` 只由 active/persisted 注入写入。
- shadow 另用 `state.shadowKnowledge`（sessionId 前缀 `shadow:`），只用于反事实统计。
- shadow 记录不得写入真实 Known，不得抑制真实 Need。
- 两者共享同一套判定，避免 shadow 与真实逻辑漂移。

### 2.5 事务与持久化

- `transaction.prepare` 携带 `contextEpoch`、`requestEvidence`；每个 fact 带 `canonicalKey`、`statementHash`。
- `controller.attempt` 传 `state.epoch` 与 `surface_inferred`；`uniqueFacts` 用 canonical key。
- `ledger.commit` 记录 contextEpoch/requestEvidence。
- `persistence.save` 保存上述字段与 `compactedRanges`（最多 64）；restore 恢复区间，恢复后的区间按 `visibility_unknown` 处理，不静默当作 known。
- 多 Need 共用同一事务时保留 `needIds` 全量归属。
- 同一 messageId 的重复 persisted 由 transaction 状态机返回 null，不重复 commit（工程幂等性与认知去重分开）。

## 3. 配置

`core/config/schema.mjs` 默认：

```yaml
sessionDedup:
  enabled: false
  ledgerWindow: 256
  requestEvidence: surface_inferred
  pressureUnknownRatio: 0.85
```

校验：

- `enabled=true` 必须同时 `context.awareness.enabled=true`，否则 ConfigError；
- `requestEvidence` 只允许 `surface_inferred` / `unverified`；
- `ledgerWindow` 1..4096；
- `pressureUnknownRatio` 0..1。

默认关闭保证 B0 行为不变；开启时强制确定性 Context Awareness，避免“关闭 CA 但仍宣称新架构”。

## 4. 接入点

| 位置 | 行为 |
| --- | --- |
| `core/runtime/app.mjs` onAgentCreated | sessionDedup 开启时 hydrate 真实/shadow 索引，再按 compactedRanges 标记 |
| `core/runtime/app.mjs` onPreStep | 构造 runtimeFacts.sessionKnowledge、sessionDedupAuthoritative、isKnownFact |
| `core/select/pipeline.mjs` isKnown | 先查规范索引；权威模式下跳过旧 nativeId 回退 |
| `core/runtime/app.mjs` shadow attempt | 写 state.shadowKnowledge，返回 shadowRecord |
| `core/runtime/app.mjs` persisted | 写 state.sessionKnowledge |
| `core/runtime/app.mjs` compaction | push compactedRanges 并 mark 两个索引 |

## 5. 测试

| 文件 | 条数 | 覆盖 |
| --- | --- | --- |
| `test/unit/session-knowledge.test.mjs` | 14 | 配置依赖、跨 Topic F001、revision、statement、factUid 多 assertion、pressure、compaction、tombstone、shadow 隔离、bounded、unverified、verified 显式证据、候选 merge、无 sourceUri 保守拒绝 |
| `test/unit/coverage.test.mjs` | 15 | 来源身份、条件/例外/证据/生命周期变化、格式修订、同 factUid 多 assertion、scope 混淆、上下文恢复与冲突 |
| `test/integration/app.test.mjs` | 2 新增 | 重复 persisted 不重复记账；恢复的压缩区间为 visibility_unknown |
| `test/unit/format.test.mjs` | 1 新增 | 同一事实被两个 Need 共享时只渲染一次且保留全部归属 |
| 全套标准 | 657 tests / 639 pass / 0 fail / 18 skipped | `docs/evidence/tests-p0p1-20261205.txt` |
| 全套 live | 657 tests / 657 pass / 0 fail / 0 skipped | `docs/evidence/tests-live-p0p1-20261205.txt` |
| focused（P0+P1） | 116 tests / 116 pass | `docs/evidence/tests-p0p1-focused-20261205.txt` |

证据：

- 全套 49,244 B，SHA256 `43676069DF071BD6B4F4B40B65DE0CFB29AA69752D9896D9F65E5F05CD90E664`；
- focused 9,209 B，SHA256 `98B38E1D7A43512819CB4A9DF41FA4BD4A72F0F09AFB9B086F370B27B0AABFA1`。

## 6. 已知限制

1. `persisted` 仍不是最终请求证据；生产 `requestEvidence` 最多 `surface_inferred`。
2. 账本上限 256 条；淘汰记录写有界 tombstone，若当前有效上下文能确定性证明完整覆盖则仍 known，否则降为 visibility_unknown，不自动假定丢失。
3. `pressureRatio` 只做保守降级；它不是请求级截断证明。
4. 语义覆盖已区分条件、例外、证据等级、生命周期等实质变化；同义改写、跨语言、多消息联合覆盖仍返回 unknown/不覆盖，未实现完整 Knowledge Delta。
5. Native Auto Recall 当前实际配置为 `autoRecall=false`（C:/Users/LYM/.openviking/ovcli.conf:16）；若未来启用，同一步可见性仍可能未知。
6. 子 Agent、多 Agent 的独立索引已按 state 分桶，但未做跨 Agent 的真实运行时并发验证。

## 7. 验收映射

16 项状态见 `P0_CLOSURE_REPORT.md` 与 `P0_DEDUPLICATION_EVALUATION.json`。摘要：

- 已实现并测试（9 项）：跨 turn 精确去重、跨 Topic 局部 ID、历史注入恢复、压缩可见性、Shadow 隔离、版本无语义变化、长 Session 有界、B0 不回归、语义覆盖正负控制。
- 部分实现（7 项）：多 Need/多路径、并发 reservation、事务 cancel/fail/retry、请求截断风险、主/子 Agent 并发隔离、失效知识显式取代、Unified Effective Context 全链路。
- NOT MEASURED：真实请求级 verified 覆盖仍为 null；P1 隔离环境已能观测真实请求，但 P0 生产证据仍为 surface_inferred。
- 运行时无法验证：跨插件同一步顺序（当前 Native 配置关闭）。
