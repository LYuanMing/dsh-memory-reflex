# E8 演进传播：Executor → Registry → KSC（2026-12-01）

## 1. 目的

E8 之前只验证了 Registry/KSC 的 50 步不变量（facts、active 集合、assertion_id、冲突、删除），没有验证 **Memory Ops 的自动整合/纠正提案经 Executor 写入后，KSC 与 Reflex 消费端能否看到新状态**。本实验补这一段传播链，不跑自动提案生成、不碰生产。

## 2. 方法

- 隔离 fixture：`_work/e8-evolution-propagation`（仓库内，测试后保留证据；不写生产 memories，不连 OpenViking，不调 LLM）。
- 语料：`ovtest/alpha.md`（F001 控制周期 137 ms、F002 同值重复、F003 队列长度 32）、`ovtest/beta.md`（F001 同值跨 topic 重复、F002 控制周期 200 ms）。
- 三次 Executor 操作（Phase 5.5）：
  1. `DEDUP_FACT`：alpha 保留 F001，标记 F002 重复；
  2. `CROSS_TOPIC_DEDUP`：beta F001 标记为 alpha F001 的重复；
  3. `SUPERSEDE_FACT`：alpha F001（137 ms）由 beta F002（200 ms）取代。
- 每次操作后重读文档、统计 fact 数；随后 `registry_sync` + `ksc.pipeline` 重建 KSC，读取 `assertions.json` 检查 lifecycle / supersession / relations。
- 复用已执行提案（target SHA 已变化）验证不会二次写入。
- 结果：`eval/results/memory-evolution-propagation-20261201.json`（4,317 B，SHA256 1f921c82c91a5c1c05f30f4cc1be30f43b602275ff3e21c9fc5616063e2dabc8）。

## 3. 结果

| 检查 | 结果 | 观察 |
|---|---|---|
| 三个操作 completed | 通过 | dedup / cross-dedup / supersede 均 completed |
| 不删除事实 | 通过 | 3→3、2→2、3→3；重复项被标记而非删除 |
| 三种标记写入原文 | 通过 | `已合并；与 F001 重复`、`已合并；见 …#F001`、`已取代；由 …#F002 取代` |
| 陈旧提案不二次写入 | 通过 | 复用返回 `idempotent_existing`，未产生新事务 |
| KSC 识别 supersede | 通过 | 被取代断言 `lifecycle=superseded`、`basis=explicit_authoritative` |
| KSC 建立 successor | **未通过** | `superseded_by=[]`、`supersedes=[]`、无 relation |
| KSC 识别 dedup | **未通过** | 两条 `已合并` 断言仍为 `lifecycle=current` |
| KSC 建立 duplicate relation | **未通过** | 两条均无 relations |

合计 **5/8 通过，3 个传播缺口**。

## 4. 三个缺口

1. **跨 topic supersede 只有 lifecycle，没有 successor 链接。** KSC 从原文 `已取代；由 … 取代` 正确判出 `superseded`，但没有把 replacement URI 解析成 `superseded_by`。Reflex 的 `successorFor` / successor 解析依赖该链接；没有链接时，消费端只能看到旧断言失效，无法按关系找到新断言（只能靠另一次检索碰巧命中）。
2. **DEDUP/CROSS_TOPIC_DEDUP 标记对 KSC 不可见。** `已合并` 既未把被合并断言标成非 current，也未生成 DUPLICATE 关系。Fact API v2 会继续把两条重复事实当作 current 返回，Knowledge Validity Gate 也不会因“重复”拒绝；Reflex 只能靠自身冗余过滤兜底。
3. **successor 语义在跨 topic 场景缺失。** 本实验的 replacement 是另一个 topic 的 fact；同 topic 的文本过渡关系可能由 KSC 关系解析建立，但跨 topic 的 Executor 写入没有建立等价关系。需要 Memory Ops 在写入标记时同时写结构化 relation，或让 KSC 从标记 URI 解析 successor。

## 5. 边界

- 8 条检查来自一个 5-fact、2-topic 的合成 fixture；不是生产语料统计。
- 提案是手工构造的，不验证 Consolidator/Corrector 的自动发现质量；也不验证 LLM 裁决、CAS/Canary、崩溃恢复。
- 没有生产写入、没有 OpenViking 请求、没有 LLM 调用；结果只说明“Executor 写入后 KSC 的传播行为”。
- `idempotent_existing` 说明同一 proposal 未重复写，但不等价于并发 CAS；FileBackend 的 `conditional_write` 仍为 false。
- 该缺口不改变生产 Active/Tier2 关闭状态。

## 6. 复现

```powershell
cd D:/OpenVikingData/dsh-memory-reflex
node eval/memory-evolution-propagation.mjs
node --test test/unit/evolution-propagation.test.mjs
```
