# Evaluation Report

> 状态：**未采集**。本文只记录评测设计、当前阻塞与已具备的运行条件；不写任何虚构数字。
> 固定记忆快照 + 100 任务回归集 + A–F 对照 + 单机制消融尚未执行。

## 1. 已具备

- 可复现真机入口：headless profile + `probe/reflex-{shadow,active}.patch.yml` + mock LLM。
- 真实 OpenViking 0.5.3：`find`+`target_uri`、`content/read`、scope 前缀校验（live 2/2）。
- 注入可观测：session `user/message` seq、`source.kind`、ledger facts/tokens、decisions/failures JSONL。
- 退路：`mode=off|shadow|active`；shadow 有独立候选池与模拟账本，无真实注入。

## 2. 数据集（pending）

| 项 | 要求 | 状态 |
|---|---|---|
| 记忆快照 | scope + 文件 SHA256 清单 + docRevision | pending |
| 任务数 | 100（50 开发 / 25 验证 / 25 测试，时间切分） | pending |
| 标注 | 可接受事实集合、must_not_inject、弃权正例 10 条 | pending |
| 项目分布 | openviking / sparklink-dev / sparklink-eval / 6tisch-parallel-join | pending |

## 3. 实验臂（pending）

A 无记忆 / B 官方召回 / C 每工具后检索（只记录）/ D 每步注入（上界）/ E Reflex 固定阈值 / F Reflex 完整。
B 需要把官方 0.5.42 装进隔离 profile；当前 headless 未装，故 B 未运行。

## 4. 消融（pending）

F−G / F−T2 / F−R / F−C / F−S / F−I / F−W / F−A / F−N / F−P / F−AF。
安全消融（F−S/F−I）只能在隔离环境运行。

## 5. 指标（定义已冻结，数值 pending）

Task Success、Steps、Tokens、Wrong-path、Injection Precision、False Injection Rate、Abstain Correctness、On-time Recall Rate、Rent per Success、Need Precision/Recall。

## 6. 阻塞

1. 100 任务标注与固定快照尚未建立。
2. 官方插件 B 臂未安装到隔离 profile。
3. G08 子 Agent 隔离未实现；多 Agent 样本不得纳入结论。
4. G01/G03/G05/G06/G07/G10 仍有 partial，按 §17.2 不得放行生产 active。

## 7. 下一步

1. 先补 `dataset/` 快照与 100 任务 JSONL，锁定 SHA256。
2. 在隔离 profile 安装官方插件，跑 B 臂。
3. 先跑 20 条快速子集校准，再跑全量；shadow 与 active 分表报告。
4. 每个数字附任务 id、session id、ledger id；无证据的数字不写入。
