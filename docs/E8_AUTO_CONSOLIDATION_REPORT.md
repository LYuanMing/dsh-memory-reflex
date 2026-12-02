# E8 自动整合：Consolidator → Executor → Registry → KSC

状态：隔离验证通过（12/12 机器检查）；生产 Active/Tier2/Executor/Canary 关闭。
日期：2026-12-03。构建：bcf174b + 本轮未提交改动。

## 1. 目的

此前 E8 的演进写入由手工提案驱动，只证明 Executor/Registry/KSC 能消费已给出的提案。本轮改为让 Memory Ops 自己的 Consolidator 发现重复、生成提案、经 Validator 与 Executor 写入 Topic，再同步 Registry 与 KSC，回答三个问题：

1. 自动整合能否收敛，而不是每轮都重复生成同一提案；
2. 整合是否原地追加标记、不删除事实；
3. 同实体不同条件的事实是否会被误合并。

不验证：自动纠正（correction）质量、LLM 语义裁决、生产语料、生产写入、任务收益。

## 2. 方法

隔离 fixture 位于 `_work/e8-auto`（`viking://user/topic-verify/memories/topics/ovtest/`）：

| 文件 | 事实 |
|---|---|
| alpha.md | F001/F002 都是「控制周期 137 ms」；F003「温度 25°C 时唤醒耗时 460 µs」；F004「队列长度为 32」 |
| beta.md | F001 与控制周期 137 ms 重复；F002「温度 -20°C 时唤醒耗时 980 µs」；F003 与队列 32 重复 |

流程（最多 5 轮）：

1. Python probe 建 fixture 与 MemoryStore/Registry，调用 `Consolidator(cfg, store, registry, DeterministicJudge(cfg)).run()`；
2. `ProposalValidator` 校验，`Executor` 执行 DEDUP / CROSS_TOPIC_DEDUP / SUPERSEDE；
3. 重建环境再次分析；无 completed 即停止；
4. `registry_sync --user-space topic-verify` 重建 Registry；
5. `ksc.pipeline --user-space topic-verify --commit-authority isolated_eval` 生成 KSC 快照并提交关系；
6. Node harness 读 probe JSON、assertions.json、relations.json，跑 12 条不变量检查。

`isolated_eval` 只用于隔离 fixture 的 KSC 提交路径，不是生产写入授权。

## 3. 结果

### 3.1 收敛

| 轮次 | 提案 | completed | refused_stale | noop | 停止原因 |
|---|---|---|---|---|---|
| 1 | 3 | 2 | 1 | 0 | executed |
| 2 | 3 | 1 | 0 | 2 | executed |
| 3 | 3 | 0 | 0 | 3 | no_progress |

共 3 completed / 1 refused_stale / 5 noop。

三个提案都是 CROSS_TOPIC_DEDUP：alpha F001↔F002（同 topic 重复）、alpha F004↔beta F003（队列）、alpha F001↔beta F001（跨 topic）。第 1 轮里 beta F001 因同一文件的 beta F003 先写入而 stale；第 2 轮重新分析后完成。**单批 proposal 的 stale 不是失败，必须迭代到无 completed。**

### 3.2 事实与条件

- 事实数 alpha 4→4、beta 3→3，三条重复事实只追加「已合并」标记，没有删除。
- 25°C / 460 µs 与 -20°C / 980 µs 两条条件事实均未合并，也没有 SUPERSEDE 关系；KSC 中保持 unknown。
- beta F001 最终标记「已合并；见 alpha.md#F001」。

### 3.3 KSC

| 指标 | 值 |
|---|---|
| assertions | 7 |
| lifecycle unknown / superseded | 4 / 3 |
| SUPERSEDE relations / committed | 2 / 2 |
| commit authority | isolated_eval（authoritative=true，committed=2，skipped=0） |

只有 2 条关系而不是 3 条：alpha F002 与 beta F001 文本相同，KSC 合并为同一个 assertion_id（多个 source_facts），一条关系覆盖两个重复来源。canonical「137 ms」和「队列 32」保持 unknown，重复断言 superseded 且 superseded_by 指向 canonical。

### 3.4 检查

12/12 通过：收敛停止、事实不删除、3 次 dedup 完成、stale 重试、noop 停循环、条件保留、canonical 保持 unknown、duplicate 标记 superseded、队列同、条件断言无 successor、≥2 条 committed SUPERSEDE。

## 4. 发现

1. **批内 stale 是正常现象**。同批提案基于同一快照；写第一个目标后，后续同文件提案的 target SHA 已变。生产整合器必须“分析→执行→重新分析”，不能把一批 refused_stale 当失败。
2. **operation 命名不精确**。同 topic 精确重复也被标成 CROSS_TOPIC_DEDUP；执行语义（跨 topic 范围、同 URI）正确，但审计字段会误导。
3. **KSC 会合并同文本断言**。因此关系数少于重复事实数是正常的，不能用“关系数=重复数”验收。
4. **条件事实未被合并**。本轮 fixture 覆盖了同实体不同条件；没有覆盖“条件相同但表述不同”或“条件被忽略后误判重复”。

## 5. 复现

```powershell
cd D:/OpenVikingData/dsh-memory-reflex
node eval/memory-evolution-auto.mjs
node --test test/unit/evolution-auto.test.mjs
```

结果：`eval/results/memory-evolution-auto-20261203.json`（9,567 B，SHA256 `ee608ba3abf168bc159d8401f0d1790d3fec41aba5431241f7095a1c8edb4c51`）。

## 6. 限制

- 2 topic / 7 fact 合成 fixture，不是生产语料。
- `DeterministicJudge`、max_llm_pairs=0：只验证规则型自动整合，不验证 LLM 裁决、语义等价或跨语言。
- 手工授权 `isolated_eval` 提交 KSC 关系；生产 CAS/Canary/Executor 未授权。
- 只跑一轮 probe；未验证并发整合、崩溃恢复、24h Worker。
- 不测量任务成功率、延迟或 token 收益；无人审。
- 未验证自动纠正，也未验证“条件不同但实体/属性相同”的冲突裁决。
