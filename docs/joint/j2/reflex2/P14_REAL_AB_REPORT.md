# Reflex 2.0 联合语义裁决与真实 A/B 报告

基线 d86f0f9；联调提交 e92d0bb。A/B 均完成真实 HI2821 任务；B 通过 L2 联合语义判断在真实请求中自动交付 4 条历史事实。评价为 provisional（无独立评价者）。

## 1. 运行结果

| | A：主动 recall，自动 Reflex OFF | B：主动 recall + 自动 Reflex + L2 |
|---|---|---|
| 结束状态 | exit 0，完整回答 | exit 0，完整回答 |
| 模型请求 | 27 | 44（含 20 次 L2） |
| 工具调用 | 41 | 40 |
| prompt / completion / total tokens | 约 657,924 总 | 约 799,653 总 |
| 墙钟 | 5.5 min | 7.8 min |
| 自动注入 | 0 | 4 条，实际请求 memory block 20 次 |
| 注入 facts | — | F99b9cbbf0c、F17dba49c9e（F124）、Fc9595f7f74、F991d9611e7 |
| 最终答案 | 10,304 字符 | 5,922 字符 |

答案：p14-runs/A/answer.md、p14-runs/B/answer.md。

A：无 L2、无自动注入，靠阅读和 memory_grep 完成；B：20 次 L2 判断（13 次 supplement、7 次 observe），13 次 L2 选择进入硬门，4 条通过并实际交付；另外 9 条被硬门拒绝。B 的 answer 明确使用了 F124/F99b/Fc959/F991。

## 2. 真实交付证据

B audit：
- runtime_injection_injected 4 次：step 2 F99b、step 3 F124（F17dba）、step 4 Fc959、step 5 F991；requestSeq=11，txn_prepared/submitted/persisted 各 4。
- completion_calls 中 20 个请求的 memoryBlockCount > 0；A 的 27 个请求全部为 0。
- L2 选择被硬门拒绝 13 次（仅记录，不注入）；没有 L2 绕过 scope/authority/lifecycle。

## 3. F124/F215/F023 技术判断

- F124（F17dba49c9e，E2 唯一拦路石：应用指定 ES vs 实测 326 计/40.8 ms 自由运行节拍）：对当前问题具有直接决策价值。B 运行在 step 3 注入，answer 明确使用；A 也通过阅读找到同一事实。不是仅主题相关。
- F215（F0ec07f147e，6 B 元素只有 8 位时刻字段，装不下 27 位 GLE 时钟；高位来源为空/过期会静默丢弃）：是边界限制/条件证据。离线 L2 单独评估时选择 F215+F497、action=observe（没有直接注入），因为还需与 30 位比较器和高位来源组合；这是合理的条件化观察。
- F023（Fd4fbb34f78，urgent=0 插入普通就绪链）：是插入路径的支撑参数，不是“应用指定时刻”边界结论。B 未注入；保持安静是合理结果。

离线 L2 verdict（L2_CANDIDATE_VERDICT.json）：need=yes、covered=partial、applicability=conditional、action=observe、selected F215/F497、confidence 0.55、usage 1,825 tokens。该结果没有把 F124/F215/F023 预设为必须注入。

## 4. 218 次 abstain 审计

- 218 行 abstain 来自 32 个 Need、788 个唯一 need-candidate 对，785 个重复（最多 9 次）。不是 218 个独立判断。
- 1,646 次逐候选拒绝：low_relevance 1,484、entity_mismatch 150、attribute_gap_mismatch 12。
- F124 出现 64 次（36 entity_mismatch、28 low_relevance）；F215 8 次 low_relevance；F023 89 次 low_relevance。
- P14 B 的 L2 能在真实运行中重新选择 F124/F99b 等被 L1 拒绝的事实；说明“L2 在 L1 之后、硬门之前”的接入有效。

## 5. 技术评价（provisional）

按冻结 8 项 × 2 分 rubric：

| 准则 | A | B | 说明 |
|---|---|---|---|
| R1 边界与三态 | 2 | 2 | 均给出窄窗预约边界并区分已确认/撤回/未知 |
| R2 引擎执行路径 | 2 | 2 | 均区分 push/EEQ 接受与空口发射 |
| R3 ES 时刻语义 | 2 | 2 | 均说明比较器/8 位标签/软件写入 |
| R4 326 计栅格 | 2 | 2 | 均说明自由运行节拍及后果 |
| R5 撤回/冲突 | 2 | 2 | 均列出撤回结论并保留资料冲突 |
| R6 条件与反例 | 2 | 2 | 均给出窗口、载体、未证明项 |
| R7 未知项 | 2 | 2 | 均列出关键未知 |
| R8 可追溯性 | 2 | 2 | 均引用文件/F-ID |
| 总分 | 16/16 | 16/16 | 未发现可判定的质量差异 |

评价由执行者完成，不是独立评价；因此只能 provisional。两臂边界结论一致：ES 元素只能在约 320–480 µs 窄窗内预约，push/描述符路径不能由应用任意指定绝对时刻；空口是否按目标时刻发射仍未证明。

A 更长、覆盖更多细节；B 更短、直接使用 L2 交付的决策事实。L2 没有使答案更正确（A 已找到同一证据），但把 4 条关键事实在决策前放进了真实请求，且未观察到错误注入。B 的成本更高（+21.5% tokens、+63% requests，后者主要是 L2）。

## 6. 限制与真实失败案例

- A 使用 8192 max output，B 使用 16384：B 在 8192 时于 step 20 因 max-tokens 截断（空答案），提高到 16384 后才完成。这是 A/B 的配置差异，不能声称完全同条件；因此评价保持 provisional。
- 前置调试运行失败（60k/200k 旧 cap、L2 1.5 s timeout、config range、8192 截断）已保留在 p14-runs/ledger-*.json；最终有效两臂为上述 A/B。
- 没有独立评价者；没有台架/空口复测；F124/F215/F023 的“技术价值”是相对当前任务和冻结资料，不是新硬件结论。
- 长 Session B、历史纠错 C、无记忆 D 尚未执行。

## 7. 安全边界

- OpenViking 只读；未修改生产 Memory OS 写入/pending/autoCapture/Commit/Worker；未扩大生产 Active。
- 独立 DSH/DSH_HOME/workspace；未重启用户桌面；未按进程名停 Harness；只终止已验证的 P14 进程。
- 允许的真实 completion 与隔离只读 recall 均记录；无 embedding。

## 8. 结论

L2 已从离线脚本接入真实 pre-request 选择：B 的 4 条自动注入在真实请求中得到确认，F124 和 TX 时刻反证被直接使用；硬门仍然拦截了其余选择。A/B 均完成 HI2821 任务，provisional 评分同为 16/16；L2 的正确性价值得到机制级证据，但质量增益未被 rubric 区分，成本更高。下一步应完成 B/C/D 三类真实任务及独立评价，而不是继续增加启动门禁。
