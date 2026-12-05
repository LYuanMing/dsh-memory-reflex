# 实施路线图（IMPLEMENTATION_ROADMAP）

- 文档版本：1.2（2026-12-05 Phase 1 契约冻结；v1.1 为 2026-12-04）
- 状态：Phase 1 契约已冻结；P0 Session Knowledge State 已隔离实现并通过 620 测试（602 pass / 18 skipped）；P1-P4 未开始
- 关联：REFLEX_COGNITIVE_ARCHITECTURE.md、ACTIVE_KNOWLEDGE_POOL_DESIGN.md、BIDIRECTIONAL_NEED_PERCEPTION.md、RUNTIME_TIMELINESS_AUDIT.md、RELIABILITY_AND_COGNITIVE_INDEPENDENCE.md、REFLEX_CAUSAL_EVALUATION_PLAN.md
- 目标：在不推倒现有 Memory Reflex、不修改官方插件、不启用生产 Active/Tier2 的前提下，按依赖顺序实现并验收完整架构。


> **Phase 1 契约冻结（2026-12-05）**：依据用户 m51734 裁决，本文件纳入 v1.2 冻结契约。冻结的是设计契约，不是产品验收。P0 只实现 Session Knowledge State（隔离、默认关闭）；Initial Recall、Active Pool、Bidirectional Need、Knowledge Delta 仍属 P1-P3。生产 Active/Tier2、工具 suspend/resume、生产 DSH Runtime 修改、官方 OpenViking 插件修改继续禁止。冻结清单与文档哈希见 `PHASE1_CONTRACT_FREEZE.md`。


---

## 0. 约束

- 不新增独立 Memory Agent；
- 不建设第二套权威知识库；
- 不建立独立可靠性数据库；
- 不依赖私有 CoT；
- 不对每个 step 全量调用 LLM；
- 不引入无限增长缓存；
- 不增加大量固定 Fact Schema 字段；
- 不降低现有资格、权限、生命周期校验；
- 不修改 DSH runtime 工具协议；
- 不伪造工具结果或修改工具参数；
- 不擅自启用生产 Active、Tier2 或工具阻塞；
- 不改变生产检索后端与服务配置。

---

## 1. 现有能力复用审计

| 现有模块 | 位置 | 复用方式 | 需要改动 |
| --- | --- | --- | --- |
| 插件生命周期 | index.mjs:13-18 | 保留 hook 注册 | 增加池与感知模块装配 |
| 运行时编排 | core/runtime/app.mjs | 保留 pre-step 唯一注入 | 增加池刷新、潜在 Need、来源标记、时序记录 |
| Need 模型 | core/need/model.mjs | 保留 NEED_KINDS/GAP_TYPES/createNeed | 增加 needClass、evidenceRef、audit 字段（不写 Fact Schema） |
| Need 检测 | core/need/detector.mjs | 保留 R1–R14 高精度规则 | 抽出规则注册表；增加行为意图与知识驱动入口 |
| DecisionFrame | core/need/decision-frame.mjs | 保留 pendingDecision/known/missing | 修正 coveredByKnown 的文本包含假设；增加 Known 来源分层 |
| provisional | core/need/provisional.mjs | 作为潜在 Need 的窄原型 | 扩展为可配置候选覆盖检查；保持默认关闭 |
| 检索适配器 | core/retrieval/* | 保留 OpenViking 请求与配额处理 | 增加池刷新调用、预算与去重；不改后端协议 |
| 候选缓存 | core/state/* | 保留 per-need 缓存 | 新增共享池，不复用为权威存储 |
| 注入事务 | core/inject/transaction.mjs | prepared/submitted/persisted 状态机 | 增加 contextEpoch、规范身份、requestEvidence |
| 注入账本 | core/inject/ledger.mjs | txn/facts/needIds/seq | 增加紧凑索引、可见性、窗口不完整标记 |
| 持久化 | core/state/persistence.mjs | 最近 256 条 injections/ledger | 增加 epoch/visibility/request 状态；明确窗口限制 |
| Initial Recall | app.mjs:1082/1108/1166-1175 | blocking Need 的 bounded sync | 新增 InitialRecallController；真实用户新 turn 触发 |
| Effective Context | context/awareness.mjs | classify/状态/increment | 新架构开启时作为强制依赖；补单位/否定/认识状态 |
| Knowledge Delta | 无 | 以完整 Fact 为组单位 | 新增 DeltaPlanner；只补条件/例外/版本/反证 |
| 选择门 | core/select/pipeline.mjs:46 | 保留 validity→necessity→known→groups→pack | 增加池优先匹配、来源/可靠性/适用性评估 |
| 价值模型 | core/select/value.mjs:13 | 保留 B/rent/risk | 扩展池成本、潜在 Need 误报成本（概念项，不先定权重） |
| 依赖闭包 | core/select/dependency.mjs:9 | 保留 REQUIRED 整组拒绝 | 池内候选也走同一闭包 |
| 资格 | core/select/validity.mjs:68 | 保留全部硬门 | 池候选使用前强制重验 |
| 适用性 | core/select/applicability.mjs:29 | 保留现有检查 | 增加对象/版本/scope 的显式状态输出 |
| Context Awareness | core/context/awareness.mjs:273 | 保留分类 | 默认仍关闭；作为 Known 的一层输入 |
| 注入格式 | core/inject/format.mjs:13 | 保留块格式 | 增加来源 authority、可靠性/适用性、cueing 模板 |
| 反馈 | core/feedback/signals.mjs:19 | 保留信号 | 增加 cited/applied/verified 分离与血缘去重 |
| 反馈交接 | core/feedback/handoff.mjs:80 | 保留默认关闭 | 增加防自证过滤 |
| 配置 | core/config/schema.mjs:4 | 保留现有默认 | 新增开关全部默认关闭 |
| 指标 | core/metrics/* | 保留现有计数 | 增加池、Need、及时性、独立性事件 |

结论：大部分能力可复用；真正新增的是 Initial Recall、Session 知识状态、共享池、潜在 Need 感知、Delta、可靠性/适用性派生、来源标记与因果评测支撑。

---

## 2. 目标模块

```text
core/activation/
  pool.mjs           # 有界池、lane、容量、淘汰
  activation.mjs     # A_i 增量更新、信号归一
  lifecycle.mjs      # 失效、版本、任务切换清理
core/need/
  intent.mjs         # 行为意图 explore/execute/recover/verify/decide
  potential.mjs      # 知识驱动潜在 Need 的准入与证据
  layered.mjs        # L0/L1/L2 调度（L2 默认关闭）
core/knowledge/
  reliability.mjs    # 等级派生，不持久化
  applicability.mjs  # 状态派生，复用现有检查
  provenance.mjs     # 三层来源与血缘去重
core/inject/
  cueing.mjs         # 认知提示模板
  ledger-index.mjs   # Session 紧凑索引/可见性/窗口标记
core/context/
  effective.mjs      # Effective Context / 覆盖状态
core/select/
  delta.mjs          # Knowledge Delta / 语义完整
core/observe/
  timeliness.mjs     # 决策/工具/请求时间点记录
  request-evidence.mjs # verified/surface_inferred/unverified
```

不新增独立服务、不新增数据库、不复制 Topic。

---

## 3. 阶段与依赖

### Phase 0：审计与基线（已完成，2026-12-05）

交付：

- 本目录 7 份文档；
- 运行时契约审计（已完成）；
- 现有机制映射与缺口（已完成）；
- B0 基线可复现实验脚本与任务集；
- B0 基线 2ad8d3e 复现 605 测试（586 pass / 0 fail / 19 skipped；同环境早先记录为 587/18，差异来自一个 live skip 计数，测试总数一致）；该历史基线不作为新架构验收证据。
- 核对工作区改动、生产配置、旧基线可复现性；不能只引用旧测试数字。

验收：

- 每个“已实现/部分实现/未实现/不支持”都有代码位置或运行时证据；
- 不把设计写成已实现；
- B0 能在固定任务集上重复运行。

依赖：无。

### Phase 1：架构与接口冻结（已完成，2026-12-05）

交付：

- ContextSnapshot、InitialRecallPlan、SessionLedgerRecord、ContextCoverage、KnowledgeDelta、RequestEvidence、ActivationCandidate、KnowledgeAssessment、InjectionPlan 契约；
- 池不变量、来源模型、NeedClass、Session 去重不变量、及时性事件 schema；
- 配置草案（全部默认关闭）；
- 与现有模块的适配层设计；
- 失败降级与回滚设计。

验收：

- 契约能覆盖 7 份文档中的所有机制；
- 不新增 Fact Schema 必填字段；
- 不改变现有默认行为；
- 评审通过后才进入实现。

依赖：Phase 0。

### Phase 2：确定性能力（不调用新语义模型；P0 已完成）

P0 完成状态（2026-12-05）：Session Knowledge State 已实现并默认关闭；规范身份包含完整 sourceUri 与 statementHash；Known/Shadow 隔离；压缩和 context pressure 降为 visibility_unknown；P0 测试 70/70，全套 620/602 pass/18 skipped。Initial Recall 与 Active Pool 仍属 P1，未在本轮实现。

范围：

实施优先级（依赖顺序，不是 MVP 裁剪）：

- P0 Session Knowledge State：实际注入、当前可见、真正缺失；
- P1 Initial Recall + Active Pool：保留并增强初始召回，提前准备后续知识；
- P2 Bidirectional Need Perception：利用当前状态和池发现缺口；
- P3 Trustworthy Injection：Delta、边际 Gain、可靠性/适用性、认知独立性；
- P4 Causal Evaluation：真实任务收益与资源成本。

- 有限激活池：容量、lane、A_i 更新、淘汰、空池；
- 增量候选更新与去重；
- Revision/Generation/生命周期失效；
- 任务级与局部级激活；
- 行为意图接口（只从公开计划、真实 Tool Call、观察构造）；
- Known/Required/Available 匹配接口（先确定性，不做语义声称）；
- 潜在 Need 准入接口（默认关闭，先 shadow 记录）；
- 可靠性等级派生（规则版）；
- 适用性状态派生（复用现有检查）；
- 来源标注与 cueing 模板；
- 防自我强化过滤；
- Session Ledger 紧凑索引、Effective Context、Knowledge Delta；
- Initial Recall 控制器与首请求预算；
- 最终注入事务一致性、requestEvidence 状态；
- 请求级时序记录。

验收：

- 池在长任务中有界；
- 池候选使用前 100% 重验资格；
- 任务切换无陈旧残留；
- 来源标记在注入块与消息 source 中均存在；
- not_applicable/ineligible 注入为 0；
- 现有 605 测试不回归；
- 新能力默认关闭时行为与 B0 一致。

依赖：Phase 1。

### Phase 3：按需语义感知验证

前置：Phase 2 的确定性边界已量化，能说明哪些情况规则无法判断。

交付：

- 小规模实验方案：输入、输出、调用条件、成本、缓存、失败停止；
- 与 Tier2 的关系说明（是否合并、是否复用候选覆盖判断）；
- 隔离环境实验，不接生产；
- 结果报告：精度、召回、成本、延迟、错误类型。

验收：

- 只有证明规则不足时才引入模型；
- 不对每个 step 调用；
- 不与 Tier2 重复计费；
- 失败可降级到 L1；
- 未经授权不启动大规模模型实验。

依赖：Phase 2。

### Phase 4：真实任务与认知独立性验收

交付：

- B0–B6 消融；
- 池、Need、及时性、可靠性、独立性指标；
- 真实隔离任务对照；
- 负控制与安慰剂注入；
- 失败案例分析。

验收：

- 至少一组配对对照显示收益或明确无收益；
- 不以注入次数、缓存命中、规则数量作为成功标准；
- 不适用知识采用率不高于 B0；
- 自我强化事件为 0；
- 所有结论标注证据等级。

依赖：Phase 2；Phase 3 只在启用语义判断时需要。

### Phase 5：Shadow 验收

前置：版本、后端、缓存一致性、来源标注、真实任务效果均核验。

交付：

- 新架构的 Shadow 窗口（重新计时，不继承旧窗口）；
- 人工复核；
- 资源与稳定性报告；
- Active 授权申请。

验收：

- Shadow 期间无错误注入、无来源丢失、无资格绕过；
- 观察周期满足现行门禁；
- 人工复核通过；
- 生产 Active/Tier2 仍需单独授权。

依赖：Phase 4。

---

## 4. 依赖关系

```text
Phase 0 审计/基线
   -> Phase 1 契约冻结
        -> Phase 2 确定性能力
             -> Phase 3 语义验证（条件触发）
             -> Phase 4 真实任务/独立性
                  -> Phase 5 Shadow
```

可并行：

- Phase 2 内池与来源标注可并行；
- 评测脚本可与实现并行，但不得用实现细节反向定义指标；
- 文档与代码同步更新。

不可并行：

- 未冻结契约就写池；
- 未做确定性边界就引入 LLM；
- 未做真实任务就申请 Active。

---

## 5. 风险与回滚

| 风险 | 影响 | 缓解 | 回滚 |
| --- | --- | --- | --- |
| 池无限增长 | 内存/延迟 | 软硬容量、字节预算、长任务测试 | 关闭 activation.enabled |
| 陈旧候选 | 错误注入 | revision/生命周期/任务切换清理 | 关闭池，回退 per-need 缓存 |
| 账本窗口截断 | 旧知识被误当 Known | 标记 incomplete；Effective Context 重查 | 回退 D0 去重 |
| 请求送达不可证 | 误报 T0/fully_known | surface_inferred/unverified 分层 | 不计收益，仅记录 |
| 跨插件重复 | 官方 Auto Recall 同知识 | 识别 source.kind；可见性未知则明示 | 不宣称完全去重 |
| Delta 语义不完整 | 片段误导 | 父命题引用；完整性检查 | 关闭 Delta，回退完整 Fact |
| 潜在 Need 误报 | 认知干扰 | 默认关闭、七条证据、shadow 先跑 | 关闭 potential.enabled |
| 来源标记丢失 | 历史知识冒充当前 | 序列化 trace 验证、单测 | 关闭注入增强，回退旧格式 |
| 可靠性被当概率 | 误导 | 只用等级、禁止概率措辞 | 移除数值显示 |
| 自我强化 | 证据污染 | 采集闸门、血缘去重、自证过滤 | 关闭 extraction/handoff |
| 语义模型成本 | 预算超支 | L2 条件调用、缓存、停止条件 | 关闭 tier2/语义层 |
| 执行前干预越权 | 阻断必要操作 | runtime 不支持就不做；不伪造 deny | 不实现 |
| 测试回归 | 现有能力受损 | 新能力默认关闭、605 基线 | 回退开关/提交 |

所有新开关默认 false；任何阶段失败都可回到 B0 行为。

---

## 6. 交付物清单

1. REFLEX_COGNITIVE_ARCHITECTURE.md（已完成）
2. ACTIVE_KNOWLEDGE_POOL_DESIGN.md（已完成）
3. BIDIRECTIONAL_NEED_PERCEPTION.md（已完成）
4. RUNTIME_TIMELINESS_AUDIT.md（已完成）
5. RELIABILITY_AND_COGNITIVE_INDEPENDENCE.md（已完成）
6. REFLEX_CAUSAL_EVALUATION_PLAN.md（已完成）
7. IMPLEMENTATION_ROADMAP.md（本文）

代码交付按 Phase 2 起逐阶段提交；本轮不实现全部新机制。

---

## 7. 验收口径

- 已实现：代码存在且有单测/集成测试；
- 已通过真实运行时验证：有真实 DSH 请求/工具/注入 trace；
- 仅隔离测试：受控环境通过，未进真实会话；
- 仅概念设计：文档契约，无代码；
- 尚未验证：有代码但无足够证据；
- 当前接口不支持：runtime 审计结论，不能伪装实现。

任何报告不得混淆以上等级；不得以文档完整、测试数量、demo 通过代替产品能力验收。