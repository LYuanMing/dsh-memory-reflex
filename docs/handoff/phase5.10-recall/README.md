# Phase 5.10 召回移交 dsh-memory-reflex

生成：2026-11-29 01:56 +08:00（root 汇总；来源 p5101-recall 收口 + p5104-deploy 索引）
状态：**已移交，等待 Reflex v3.2 接入；memory_ops 不再开发 DSH 主动召回控制器。**

## 1. 职责边界（用户 m08113）

| 系统 | 职责 |
|---|---|
| OpenViking | 记忆形成：提取、Topic 存储、原生检索、索引、会话归档、CAS 写入保护 |
| memory_ops | 记忆演进：变化监控、Fact Registry、一致性审计、整合、纠正、事务执行；共享事实基础设施 |
| dsh-memory-reflex | 知识使用：认知需求检测、主动召回、预测预取、事实选择、上下文注入、注入成本控制 |

- memory_ops 保留 `fact_recall.py` 与 Query Projection 作为共享检索基础设施；不再把这些策略接入 DSH 自动注入。
- Recall Proxy 暂停进一步召回策略优化，保留为过渡兼容层；live 1939 未重启/未替换。
- G4/G5 召回质量门禁转交 Reflex，不计 memory_ops Phase 5.10 失败。
- 生产自动召回仍关闭（`autoRecall=false`）；在 Reflex 具备生产能力前保留经过验证的原生召回选项。

## 2. 本目录内容

| 文件 | 说明 |
|---|---|
| `HANDOFF_TO_REFLEX.md` / `.json` | p5101 完整移交：20 回归集、NEW_20 held-out、逐项结果、失败原因、fallback 矩阵、延迟/token、命令、SHA |
| `gui20-results.json` | Phase 5.9 真实 DSH GUI 20 查询逐 turn 证据 |
| `p59-gui-REPORT.md` | Phase 5.9 GUI 召回报告 |
| `REFLEX_HANDOFF_INDEX.md` | p5104 G4/G5 移交索引（含权威证据路径） |
| `SHA256_5_9_1.txt` | 被暂停的 5.9.1 Proxy 代码基线 SHA |
| `MANIFEST.json` / `SHA256SUMS.txt` | 本目录文件完整性 |

## 3. 关键实测（只作事实记录，不是 Reflex 验收）

- 20 查询回归（命中=目标 topic 下任一 fact 行，topic 级）：fresh registry + candidate pool 20/20；fresh no pool 19/20（R20 miss）；old registry + pool 17/20（R08/R19/R20，3 个 stale topic 被正确拒绝）；5.9.1 baseline 17/20。延迟 mean/p95：1217.4/2553.8 ms（fresh+pool）vs 293.2/369.7 ms（baseline）；所有变体 overflow=0、excluded_injected=0。
- NEW_20（精确 gold fact，held-out）：v1 fact_hit 14/20、strict 10/20；v2 15/20、strict 12/20；N11–N15 根因是 Stage-1 topic 检索排名（目标 topic 在 list limit 200/332 才出现），不是 fact 选择。最终 limit=400 工作树只做 N11 单条 smoke，**未完整复跑**。
- Phase 5.9 GUI：target_topic_hit 11/20、fact_hit 11/20、strict answer 13/20；6 个 native 可检索但未注入（Q7/Q11/Q12/Q13/Q15/Q16/Q17）；2 个 partial_stale、2 个 invalid、2 个 false negative；excluded 0。Q7 等具体 fact 未逐条复现（GUI transcript 丢失）。
- 结论：按停止前实测 fact_hit 15/20=75% < 90%、strict 12/20=60% < 85%，**不建议启用 autoRecall**。这些门禁归 Reflex。

## 4. Reflex 接入时应优先解决的问题

1. **Stage-1 topic 选择**：目标 topic 可能不在 native context face 的 entries 中；候选池需要独立于已裁剪 entries 的 topic 候选发现（但不要复制 memory_ops Proxy 的召回策略）。
2. **事实级选择**：topic 命中不等于 fact 命中；需要 Current/Historical/Hypothesis/Conflict 分区与条件保留。
3. **条件与证据等级**：不同实验条件的事实不得合并；用户报告不得升级为已验证。
4. **stale 保护**：Registry 与源 Topic 不一致时禁止注入旧事实；重读原始 Topic 或使用共享 Fact API 的 source_status。
5. **注入预算**：总 token 预算必须由 Reflex 统一控制，不能因事实投影无限追加。
6. **失败回退**：Native 检索保留；Fact 层失败时应回退 Native，不阻断 DSH；Proxy 进程级故障行为仍需 Reflex 真实测试。
7. **评测口径**：topic 级命中与 fact 级 gold 命中不可混用；回答正确率与 Fact Hit 分开记录。

## 5. 共享事实接口（memory_ops 交付，供 Reflex 使用）

memory_ops 正在实现只读 Fact Query API（Phase 5.10.7，端口 1940 预留）：字段 fact_uid/topic_uri/local_fact_id/statement/conditions/evidence_level/lifecycle_status/source_revision/evidence_refs/supersedes/superseded_by，支持按 Topic、事实身份、查询与授权范围检索。Topic 正文仍是唯一权威存储；Reflex 无写入权限、不得访问 Executor。接口契约完成后再更新本 README。

## 6. 未验证/风险

- 最终 limit=400 代码未完整跑 20+20；候选池延迟 +0.8–1.0s，首请求 BM25 索引另约 0.97s。
- 生产 registry 仍 332 topics/9,199 facts + 3 stale topics，未重建；proxy 对 stale 有保护，但 native 检索新鲜度未重测。
- 5.9 GUI 六个 content-delivery miss 未逐条 fact 级复现。
- 五类 fallback 仅 stale registry 间接验证；异常注入、proxy 停止、上游不可用、DSH 重启未测。
- live proxy 1939 运行的是 5.9.1 内存代码；磁盘代码已恢复 5.9.1 baseline，但运行进程与磁盘文件无法证明一致（重启由 service lifecycle 统一处理）。
