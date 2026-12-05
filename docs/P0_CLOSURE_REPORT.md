# P0 Session Knowledge State 收尾报告（P0_CLOSURE_REPORT）

- 日期：2026-12-05
- 仓库：`D:/OpenVikingData/dsh-memory-reflex`
- 分支：`joint/m14964-integration`
- P0 初次实现：`598b993`
- 本轮收尾：工作树改动，提交号见提交记录
- 生产状态：`mode=shadow`、`tier2.enabled=false`、`sessionDedup.enabled=false`

## 1. 裁决与范围

用户 m52311 接受 P0 作为阶段性隔离实现，但不接受“Session Knowledge State 已完整验收”。本轮只做有限收尾，不扩大总体架构：

1. 规范来源身份，禁止 `scopeUri` 冒充具体来源。
2. 身份与语义覆盖分离，条件、例外、证据性质、认识状态变化不得直接抑制。
3. 审计并接入 Unified Effective Context；`SessionKnowledge` 不再是唯一 Known 来源。
4. 关闭可由确定性产品路径验证的事务、多 Need、异步、隔离缺口。
5. 修正冻结文档中的局部身份冲突，更新哈希与变更原因。
6. 保持生产边界：不启用 Active/Tier2/sessionDedup，不改 runtime、官方插件和知识库后端。

本轮**没有**实现完整 Knowledge Delta、跨语言语义去重、真实模型认知收益评测，也没有把 657 项工程测试当作认知效果验收。

## 2. 本轮关闭的缺口

### 2.1 来源身份：scope 不再替代 source

`core/facts/identity.mjs` 的 `canonicalSourceUri` 现在只接受显式 `sourceUri` / `documentUri` / `topicUri` / `uri`：

- 只有 `scopeUri` 时返回空串，`canonicalAssertionKey` 返回 `null`，保持 unbound。
- 显式来源等于 `scopeUri` 时返回空串。
- 显式来源只是 `scopeUri` 之上的目录前缀（以 `/` 结尾）时返回空串。
- unbound 事实不合并、不抑制，但可进入候选比较。

新增控制：

- 相同项目 `scopeUri`、无具体 `sourceUri` → unbound。
- 显式来源等于 scope → unbound。
- 目录前缀冒充具体文档 → unbound。
- 显式 `topicUri` 指向具体文档 → 可绑定。

### 2.2 身份与覆盖分离

保留 `canonicalAssertionKey`：

```text
sourceUri + (assertionId > factUid > nativeId > id) + statementHash
```

revision 不进入覆盖 key；只有格式调整、语义不变的 revision 继续抑制。新增 `core/facts/coverage.mjs`：

| 函数 | 作用 |
| --- | --- |
| `coverageSignature(fact)` | 提取 statement、assertionType、conditions、exceptions、evidenceLevel、evidenceStatus、lifecycleStatus、modality、owner、attribute、entities、validFrom、validTo |
| `coverageHash(fact)` | 语义指纹，sha1 前 20 位 |
| `compareCoverage(previous,next)` | 返回 `changed/substantive/changes`；revision 不参与 |
| `coverageStateFor(fact,changes)` | 映射 `outdated` / `condition_missing` / `partially_known` / `evidence_insufficient` |

`SessionKnowledge.assess(fact,{pressureRatio,contextKnowledge})` 在 canonical key 相同、statementHash 相同后继续比较语义指纹：

- 条件变化 → `condition_missing`。
- 新增例外、断言类型或适用范围变化 → `partially_known`。
- 建议值 vs 实际加载值、假设 vs 已验证、证据等级变化 → `evidence_insufficient`。
- 生命周期 `superseded`、有效期结束 → `outdated`。
- 仅 revision 或格式变化 → 仍 `fully_known`。

这些状态会进入后续选择，不会被当作“已经知道”直接抑制。

### 2.3 Unified Effective Context

`SessionKnowledge` 现在明确是“历史注入身份与可见性索引”，不是唯一 Known 来源。`assess` 接受确定性 `ContextKnowledge`：

- 账本没有记录，但当前有效上下文能完整证明 → `fully_known`，source=`effective_context`。
- 账本记录可见，但上下文给出 `conflicted` / `outdated` / `partially_known` → 负状态覆盖账本正状态。
- 账本淘汰写有界 `evictedKeys` tombstone；淘汰本身只说明“账本窗口不完整”，不证明知识丢失。
- 压缩、不可见、unverified 时可借助上下文恢复；不能恢复才 `visibility_unknown`。
- `pressureRatio >= 0.85` 先查上下文；只有无法确认时才降级，不再单独作为“知识已丢失”的证明。

### 2.4 多 Need、异步结果与激活去重

- `core/inject/format.mjs`：同一 canonical fact 只渲染一次；多个 Need 共享时保留全部归属（`适用 Need：need-a, need-b`），transaction/ledger 的 `needIds` 保留全量。
- `scheduleRecall` 捕获 `sessionId/agentId/contextEpoch/taskKey/mode`；异步结果返回时若任务已切换，写 `async_recall_stale` 并丢弃，不污染新任务候选。
- `noteActivation` 对同一 fact 每 step 只强化一次；召回、选择和重复回调不会把同一信号叠成更高激活。

### 2.5 事务与持久化

- 重复 `persisted` 事件返回 `null`，不重复 commit ledger、预算或 SessionKnowledge。
- `submitted` 不能把已 `persisted` 的事务回退。
- `persistence.save` 保存 256 条 injections、64 个 `compactedRanges`、ledger；restore 后压缩区间按 `visibility_unknown` 处理。
- 事务取消/失败/真实重试仍只做了部分覆盖，见 §4。

## 3. P0 验收项状态

共 16 项（原 14 项 + 语义覆盖 + Unified Effective Context）：

| ID | 项目 | 状态 | 主要证据 |
| --- | --- | --- | --- |
| P0-01 | 同一 Session 跨 turn 精确去重 | pass | app + session-knowledge 测试 |
| P0-02 | 跨 Topic 局部 ID 冲突 | pass | identity + coverage 15 条 |
| P0-03 | 多 Need 及多路径候选去重 | partial | format 共享事实测试；异步/Native 共存未测 |
| P0-04 | 并发 reservation | partial | budget 单测；真实并发 pre-step 不存在 |
| P0-05 | 事务重试及幂等 | partial | 重复 persisted、submitted 不回退；cancel/fail/retry 未走真实产品路径 |
| P0-06 | 历史注入恢复 | pass | compactedRanges 恢复测试 |
| P0-07 | 压缩后的可见性变化 | pass | compaction 测试 |
| P0-08 | 请求截断风险 | partial | 只有 pressure 降级，无真实序列化截断观测 |
| P0-09 | Shadow 与真实 Known 隔离 | pass | shadow 不写真实 ledger |
| P0-10 | 主/子 Agent、Session 隔离 | partial | Session 隔离已有；子 Agent 并发未实测 |
| P0-11 | 版本无语义变化不重复注入 | pass | revision-only 测试 |
| P0-12 | 已失效知识覆盖 | partial | lifecycle 映射存在；显式取代端到端未测 |
| P0-13 | 长 Session 资源有界 | pass | 256 条上限 + evictedKeys + 上下文恢复 |
| P0-14 | 新架构关闭时 B0 不回归 | pass | 默认关闭全量通过；605 基线已复现 |
| P0-15 | 语义覆盖正负控制 | pass | coverage 15 条 |
| P0-16 | Unified Effective Context | partial | API 与单测完成；完整选择路径仅在 awareness 开启时接入 |

汇总：**9 pass / 7 partial / 0 NOT_MEASURED**。不是 14/14，也不是 16/16。

用户 m52311 列出的五项 P1 前置基础缺口：

| 缺口 | 状态 |
| --- | --- |
| 同 statement、不同条件及证据性质 | 已关闭（P0-15） |
| 来源身份与 scope 混淆 | 已关闭（P0-02） |
| 统一有效上下文入口 | 部分关闭（P0-16） |
| Shadow 不影响真实 Need | 已关闭（P0-09） |
| 事务重复提交及恢复 | 部分关闭（P0-05/P0-06） |

没有发现严重的身份错误、跨 Session 污染或系统性错误抑制；因此 P1 可以在隔离、默认关闭、生产 Shadow 不变的条件下继续。Unified Effective Context 和事务 cancel/retry 仍是 P1 期间必须补齐的欠账。

## 4. 仍未关闭

1. **Unified Effective Context 完整链路**：`context.awareness` 默认关闭；只有开启且 `sessionDedup.enabled=true` 时才进入选择路径。当前测试覆盖 `assess` API，不等于真实产品路径全量验证。
2. **事务 cancel/fail/retry**：重复 persisted 和状态机回退已测；取消、失败、重试后的“不产生重复消息”没有真实运行时证据。
3. **真实请求截断**：只有 pressureRatio 保守降级，没有捕获序列化请求被截断的现场。
4. **主/子 Agent 并发**：Session 隔离与子 Agent 开关有测试，但没有并发子 Agent 同时写 Known 的运行时验证。
5. **显式失效/取代**：coverage 有 `outdated` 映射，但没有“上游撤销一条已注入知识”的端到端产品路径。
6. **语义范围**：只做确定性条件/例外/证据/生命周期比较；同义改写、跨语言、多消息联合覆盖仍返回 unknown。
7. **请求级 verified**：生产仍 `surface_inferred`；P1 隔离环境已捕获真实序列化请求，但不能当作生产请求覆盖证明。

## 5. 测试与证据

| 项目 | 结果 | 证据 |
| --- | --- | --- |
| 全量标准 | 657 tests / 639 pass / 0 fail / 18 skipped | `docs/evidence/tests-p0p1-20261205.txt`（49,244 B，SHA256 `43676069DF071BD6B4F4B40B65DE0CFB29AA69752D9896D9F65E5F05CD90E664`） |
| 全量 live | 657 tests / 657 pass / 0 fail / 0 skipped | `docs/evidence/tests-live-p0p1-20261205.txt`（49,177 B，SHA256 `90F5BE78CD143A557F1419383A5BF9B2689C9B173EF47497BE7AF49D6F775A50`） |
| P0+P1 focused | 116 tests / 116 pass / 0 fail | `docs/evidence/tests-p0p1-focused-20261205.txt`（9,209 B，SHA256 `98B38E1D7A43512819CB4A9DF41FA4BD4A72F0F09AFB9B086F370B27B0AABFA1`） |
| 基线 `2ad8d3e` | 605 tests / 586 pass / 0 fail / 19 skipped | `docs/evidence/tests-b0-2ad8d3e-20261205.txt` |
| P0 初次 | 620 tests / 602 pass / 0 fail / 18 skipped | `docs/evidence/tests-p0-20261205.txt` |
| 真实 DSH 请求 | 5 场景，8 项检查全 true | `docs/evidence/dsh-request-observation-20261205.json` |

本轮新增 37 项测试：语义覆盖 15、激活池 11、Initial Recall 8、共享 Need 渲染 1、重复 persisted 1、压缩恢复 1。相对 P0 初次 620，当前 657。

真实 DSH 观测证明的是：首请求序列化 messages 含 Reflex 块、同 Session 跨 turn 不重复、新 Session 不串 Known、普通无缺口输入不发起投机检索。它不证明模型认知收益，也不证明生产请求覆盖。

## 6. 冻结文档一致性

`docs/ACTIVE_KNOWLEDGE_POOL_DESIGN.md` 已做最小修订：

- §2.2 去重改为 P0 canonical assertion key；同一 `factUid` 可对应多个 Assertion，不得按 factUid 合并。
- §6.4 精确身份复用同一规则；`scopeUri` 不替代具体来源，语义覆盖由 `coverageSignature` / `SessionKnowledge.assess` 判断。
- 新文件 24,143 B，SHA256 `6245E394C083B8154A4E281C3AA2BDEFD249ABDBAFE32F543AE10801F7707CAF`。

`docs/PHASE1_CONTRACT_FREEZE.md` 已更新该哈希/字节，修正 619→620，并新增 §7 变更记录。其余六份冻结文档哈希未变。

## 7. 结论

P0 从“7 pass / 7 partial”推进到“9 pass / 7 partial”。最危险的三个错误抑制来源已经关闭：

- 无具体来源的知识不再因局部 ID/scope 相同而合并。
- statement 相同但条件、例外、证据性质变化不再直接 `fully_known`。
- 账本淘汰和上下文压力不再自动证明知识丢失。

但 P0 仍不是完整认知去重验收。P1 的激活池必须复用本报告的规范身份和覆盖接口；不得在池内重新定义身份，也不得把“池命中”当成 Known 或绕过来源、资格、生命周期和权限校验。

生产边界不变：Active、Tier2/L2、sessionDedup、runtime 修改、官方插件修改、知识库/索引/后端配置修改均未批准。
