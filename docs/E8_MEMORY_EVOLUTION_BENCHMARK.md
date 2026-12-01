# E8 Memory Evolution Benchmark（2026-12-01）

状态：**已测（Isolated-Validated，带限制）**。50 步合成知识演进序列，驱动隔离的 Memory Ops Registry Sync + KSC 快照；不触碰生产 OpenViking、不启动 Reflex active。生产 Active/Tier2 仍关闭。

## 1. 目的与口径

m22514 的 E8 要求验证长序列知识演进：身份稳定、事件遗漏恢复、重复识别、条件/证据保留、冲突处理、整合信息损失、纠正误改、CAS/崩溃恢复、Canary 回滚。本轮先覆盖**可自动验证的 Registry/KSC 演进不变量**：

- 50 步、10 类变更循环：改值、加事实、删事实、重命名 topic、跨项目移动 topic、跨 topic 重复事实、新增同 key 冲突值、保留冲突、回退、无变更重写。
- 每步调用 `memory_ops.registry_sync`（增量构建 + 原子发布），记录 `action`、facts、added/changed/removed、retired、index_digest。
- 每 5 步做一次全量重建（独立 index）与 KSC 快照（`memory_ops.ksc.pipeline`），比较 active fact 集合、身份、冲突、删除。
- 所有数据在 `_work/e8-evolution` 隔离目录；6 个 topic / 30 条初始事实 / 3 个项目。

## 2. 结果（50 步）

| 指标 | 结果 |
|---|---|
| 步数 / 错误 | 50 / **0** |
| 增量发布 / unchanged | 36 / 14 |
| facts 计数与期望一致 | **50/50** |
| 每 5 步全量重建的 **active fact 集合**与增量一致 | **10/10** |
| 未变更事实的 KSC assertion_id 稳定 | **267/267（1.00）** |
| 计划内同 key 冲突被 KSC 标 confirmed | **9/9** |
| 删除事实在下一快照消失（重复事实场景按剩余副本判断） | **5/5** |
| KSC 最终 corpus_completeness / pending_evolution | complete / 0 |

**关键发现：index_digest 不能直接比较增量与全量重建。** 10/10 检查点 active fact 集合完全一致，但 `index_digest` 10/10 不相等：增量 Registry 保留 retired 墓碑，50 步后 `retired=63`，全量重建 `retired=0`。墓碑随每次改值/删除累积（11→24→37→49→62→63），说明：

- 用 `index_digest` 判断“增量与全量等价”会得到假阴性；应比较 active fact 集合（fact_uid + statement + status）或单独的 active digest。
- 增量 Registry 需要墓碑压缩/归档策略，否则长期运行后 retired 无界增长；当前同步实现没有自动 prune。
- 这不是本轮引入的缺陷，是既有 Registry 行为；本轮第一次用 50 步序列量化出来。

## 3. KSC 消费侧观察

- 36 条事实生成 36 条 assertion（29 个 knowledge key），冲突事实同 key 不同值时两条 assertion 均为 `conflict_status=confirmed`；这是 KSC 的冲突标注，不是自动裁决。
- 同一文本跨 topic 重复时 KSC 会合并为同一 assertion_id（多 source facts），因此“删除一条副本”不会让 assertion 消失；E8 的删除检查已按剩余副本数判断，5/5 正确。
- `corpus_completeness=complete`、`pending_evolution=0` 只说明 Registry 与磁盘 topic 一致，不证明语义演进正确；冲突/取代的语义裁决仍未验证。

## 4. 限制（诚实声明）

- 合成 6 topic / 30–36 facts，不是生产语料；变更由脚本确定性生成，非真实用户/Agent 演进。
- 只验证 Registry Sync + KSC 构建的不变量；没有跑 Fact API 服务、Reflex active 注入、Memory Ops 自动整合/纠正提案、CAS/Canary 回滚、崩溃恢复。
- 没有验证跨 topic 语义等价合并、条件/例外/证据在演进中的保留；这些需要带条件/证据标注的语料。
- 冲突只验证“被标 confirmed”，没有验证系统是否应自动裁决；生产仍应人工/策略裁决。
- 50 步不等于 24h Worker 或 14 天 Shadow；不替代真实长期运行。

## 5. 证据与复现

- 脚本 `eval/memory-evolution-benchmark.mjs`；指标库 `eval/lib/evolution.mjs`；单测 `test/unit/evolution.test.mjs` 2/2。
- 结果 `eval/results/memory-evolution-20261201.json`（232,067 B，SHA256 `3e33984d456fc4a3cd407399b1720ff089e15f4727f2cb4f63b2045d6b62c617`）。
- 复现：`E8_STEPS=50 node eval/memory-evolution-benchmark.mjs`（需要 `D:/OpenVikingData/venv/Scripts/python.exe` 与 `PYTHONPATH=D:/OpenVikingData`）。
- 测试：标准 463（445 pass + 18 skipped，`docs/evidence/tests-full-20261201az.txt`）；full live 463/463（`docs/evidence/tests-full-20261201ba.txt`）。
