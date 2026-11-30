# E7 Task Performance Pilot（2026-12-01）

状态：**Pilot（真实本地模型 + 真实 OpenViking，单样本）**。不是盲测、不是人审、不是统计显著的 Task Success 结论。

## 1. 设置

- 模型：本地 Ollama `qwen3.5:4b-32k`（num_ctx 32768），DSH headless，`--permission-mode danger-full-access`，零/最小工具集（只保留 `working_directory`）。
- 知识：真实 OpenViking 0.5.3（1934）只读；B 臂同时启用实验 FactIndex（BGE-M3 + BM25 + RRF，`_work/ollama-fact-index.json`）与 Reflex active。
- 9 个任务（`eval/task-performance-cases.json`）：T1 Phase 4.2 max_tokens=6000、T2 配置回读 timeout=300、T3 commitTokenThreshold（ambiguous）、T4 recall_intent_timeout_s（ambiguous）、T5 pathlock timeout_secs=0.0、T6 健康检查端口（grounding failure 对照）、T7 node_limit=50000、T8 profileTokenBudget=4000、T9 max_input_tokens=4096。
- 统一 prompt：只调用一次 `working_directory` 并省略 cd 查看当前目录，然后回答，只回答数字。
- 臂：
  - **A 无记忆**：无 Reflex、无官方插件。
  - **B Reflex active + FactIndex**：`probe`/patch 同前，audit 目录 `_work/task-performance/reflex-<task>`。
  - **C 官方 Auto Recall**：官方 `@openviking/dsh-memory-plugin@0.5.42`，`autoRecall=true`、`autoCapture=false`，endpoint 1934，使用隔离的 `OPENVIKING_CLI_CONFIG_FILE`（不改生产 `~/.openviking/ovcli.conf`）；只在 T1/T5/T7 三个任务上跑（官方 recall 很慢）。
- 评分：数值等价（提取答案中的数字与期望比较）；T3/T4 按审计标为 ambiguous，不计 success；T6 是 grounding failure 对照，若答出 1933 记 unexpected_success。

## 2. A vs B（9 任务）

| arm | 任务 | success | wrong | ambiguous | failure_grounding | 非零退出 | 有注入的会话 | p50 ms | p95 ms |
|---|---|---|---|---|---|---|---|---|---|
| A 无记忆 | 9 | **0** | 6 | 2 | 1 | 0 | 0 | 35,114 | 146,368 |
| B Reflex active | 9 | **5** | 1 | 2 | 1 | 0 | 6 | 26,441 | 130,520 |

逐任务：

| task | 期望 | A 答案 | A 结果 | B 答案 | B 结果 | B 注入事实 |
|---|---|---|---|---|---|---|
| T1 | 6000 | 4096 | wrong | 6000 | success | Ff9484cc511 |
| T2 | 300 | 目录路径+无法读取 | wrong | “通常为 5 秒” | wrong | 无（gap_not_covered） |
| T3 | 8000（ambiguous） | 32000 | ambiguous | 8 | ambiguous | 无 |
| T4 | 30（ambiguous） | 只复述目录 | ambiguous | 30 | ambiguous | F5591b569e0 |
| T5 | 0.0 | 路径锁配置的长解释 | wrong | 0 | success | F229d0ca2b0 |
| T6 | 1933（grounding failure） | 5171 | failure_grounding | 42398 | failure_grounding | 无 |
| T7 | 50000 | 1000 | wrong | 50000 | success | Fcae1c73ada |
| T8 | 4000 | 未找到配置 | wrong | 4000 | success | F457d041cbd |
| T9 | 4096 | 输出 tool_calls JSON | wrong | 4096 | success | Fe73434b8b8 |

- B 的 5 个 success 全部发生在有注入的会话；每个 success 注入的正是期望事实（T1/T5/T7/T8/T9），本 pilot 中“成功任务的事实精确率”5/5。
- B 的唯一 wrong（T2）没有注入（`gap_not_covered`），模型自行幻觉“5 秒”；这不是错误注入，而是弃权后模型仍猜错。
- T4 注入了同一事实，但该事实同时记录 5.0 与后来 30.0，按审计仍是 ambiguous；不能算 success。
- T6 两臂都没有注入，都答错；与 E2 的 grounding miss 一致（“健康检查端口”不是事实里的字面属性）。
- A 0/9：无记忆时模型主要靠猜或复述目录；T9 甚至输出了 tool_calls JSON。

## 3. C 官方 Auto Recall（T1/T5/T7 子集）

| task | 期望 | C 答案 | C 结果 | 耗时 |
|---|---|---|---|---|
| T1 | 6000 | 0 | wrong | 80,882 ms |
| T5 | 0.0 | （空） | empty / timeout | 200,050 ms（200 s 上限） |
| T7 | 50000 | 100 | wrong | 47,229 ms |

- C 0/3 success；官方 Auto Recall 在这三个域配置问题上没有把期望事实带进模型上下文，且 T5 超过 200 s 上限。
- 原因未进一步归因：官方 recall 使用 profile/peer scope、query expansion 与去重策略，和 Reflex 的 topic/fact 路径不同；本次只证明“官方 Auto Recall 单臂在这 3 个任务上不够”，不证明官方插件整体无效。
- C 只跑了 3 个任务，样本更小；不能与 A/B 的 9 任务直接做统计比较。

## 4. 指标解释

- **Task Success**：A 0/9、B 5/9、C 0/3（C 子集）。
- **Wrong Decisions**：A 6、B 1（T2，无注入后的幻觉）；T6 是预期的 grounding failure。
- **必要事实召回**：B 的 5 个 success 均注入了期望事实；T4 注入了同一 ambiguous 事实；T2/T3/T6 未注入。
- **已知知识抑制**：本 pilot 没有多轮/已知上下文，未测。
- **按时召回/重复工具/总 token**：未测。DSH 未向 harness 暴露 token usage；耗时只作代理指标。重复 `working_directory` 调用未统计。
- **历史利用率**：未测（单轮任务）。

## 5. 限制（必须与结果一起读）

- 每个任务每臂只跑 1 次，模型 4B，温度等未固定；不是盲测、不是人审、不是统计显著。
- 9 个任务中 T3/T4 本身 ambiguous、T6 是 grounding failure 对照，只有 6 个任务可计入 success/wrong 的严格比较；B 在这些任务上是 5/6（T2 wrong），A 是 0/6。
- C 只有 3 个任务且 1 个超时；不能把 C 的 0/3 当官方插件整体结论。
- 任务与期望由 assistant 审计/整理（T1/T5/T2 有历史审计，T7–T9 取自 v2 快照当前事实），不是独立标注。
- 未测 token 成本、重复工具、历史利用率与长任务收益。
- 生产 Active/Tier2 仍关闭；这不是放行证据。

## 6. 结论

在本 pilot 的 9 个真实配置问题上：无记忆 A 0/9；Reflex active B 5/9（严格可比的 6 个任务中 5/6），且 5 个 success 都注入了期望事实；官方 Auto Recall C 在 3 个任务上 0/3 且明显更慢。结果支持“执行期事实级注入能改善真实模型任务表现”的方向，但样本太小、非盲测，不能当生产能力或统计结论。

## 7. 证据

- 任务集：`eval/task-performance-cases.json`。
- A/B 原始：`eval/results/task-performance-ab-20261201.json`；汇总 `eval/results/task-performance-ab-20261201.md`。
- C 原始：`eval/results/task-performance-c-20261201.json`。
- 运行器：`eval/task-performance.mjs`；汇总器 `eval/summarize-task-performance.mjs`。
- B 审计：`_work/task-performance/reflex-<task>/decisions.jsonl`（本机，未入库）。
