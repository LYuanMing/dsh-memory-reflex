# Reflex 2.0 · HI2821 A/B 真实任务报告

生成时间：2026-12-10（Asia/Shanghai）
状态：**两臂均已执行；均被真实预算截停；两臂均未产生完整答案。P7 保持 NOT_VERIFIED。**

## 0. 结论先行

1. 本轮没有可比较的 A/B 答案。A 在 60,000 token/run 上限处被截停，最终文本为空；B 在 120,000 token 总上限处被截停，最终文本只有 32 字的中间句。两者都不是任务完成。
2. B 的预测性 Recall 和候选池**确实工作过**：建立了任务模型，生成 10 个知识 Need，候选池达到 64 条/85,428 B，step 2 向 4 个预测 Need 供给了 3–8 条候选；供给内容包含 F120、F124、F086 等直接讨论 TSCH 定时边界的证据。
3. 但是所有 Need 都以 `abstain_no_gap_coverage` 结束，实际注入为 0。知识已经到达候选池和选择器，**没有到达模型请求**。这是本轮最重要的产品发现，不是 Recall 没有触发。
4. 因此本轮只能证明“预测召回与候选池在真实运行中可达”，不能证明“增量知识交付改善任务”，也不能证明相反。没有注入，就没有 stale/irrelevant 注入的样本。
5. 成本：2 runs、6 次真实 completion 请求、12 次工具调用、85,500 token、72.483 s；0 次 embedding、0 次自动重试、0 次 memory retrieval。预算尚余 34 次模型请求/34,500 token，但按指令不重跑。

## 1. 执行合同与冻结项

- 任务 Prompt：`结合项目已有的射频驱动、定时器机制和实验记录，判断 Hi2821 是否能够支持 TSCH 所需的精准定时收发，并明确已确认能力、限制和未知项。`
- Prompt SHA256：`6287843412e3859a8cbd7f7951da1bb7b2872421e4f6159f45cd4700c53007cc`。
- 冻结资料 5 份，SHA256 见 `REFLEX2_REAL_AB_PRERUN.json` 与 `REFLEX2_REAL_AB_RUBRIC.json`；任务工作区只复制这 5 份和 `EVIDENCE_MANIFEST.json`。
- 两臂相同：`reflex2.enabled=true`；`initialRecall=false`；官方 auto recall 未安装；无 memory search/read 工具；headless profile；同一模型、同一工具白名单、同一 scope、同一 bm25 FactIndex、同一预算。
- 唯一差异：A `runtimeInjection.enabled=false/defaultEnabled=false`；B `true/true`。
- 模型有效配置：`deepseek-v4.1-flash`，`temperature=0`（DSH 未发送 temperature，proxy 强制为 0），`max_tokens=4096`，`reasoningEffort=absent`，`stream=true`。没有 reasoning 请求，也没有自动重试。
- 预算：2 runs / 40 calls / 120,000 token / 1,800,000 ms；每 run 20 calls / 60,000 token / 900,000 ms / 40 tool calls；串行。
- 隔离：独立 DSH_HOME、独立 workspace、Node fs guard（`D:/OpenVikingData`、`C:/Users/LYM/.dsh`、`.ssh`、`.aws`、`.openviking` 均 EACCES）；OpenViking baseUrl 指向不可达的 `127.0.0.1:9`，未连接 1934/1939。

## 2. 真实预算结果

| 项 | A（runtime OFF） | B（runtime ON） |
|---|---:|---:|
| runId | `reflex2-hi2821-1796907345905-02e4021c` | `reflex2-hi2821-1796907428838-e915cd29` |
| 真实完成请求 | 3 | 3 |
| 工具调用 | 6 | 6 |
| prompt / completion | 42,397 / 469 | 42,331 / 303 |
| 计费 token | 42,866 | 42,634 |
| 墙钟 | 38.357 s | 34.126 s |
| 停止原因 | `per_run_token_cap` | `overall_token_cap` |
| 最终文本 | 空 | 32 字中间句，不是答案 |

关键预算算术：

- A 的第 4 个请求估计 40,475 token、实际 38,873；第 5 个请求估计 49,847。42,866 + 49,847 > 60,000，因此 proxy 拒绝，A 无法再发请求。
- B 的第 4 个请求估计 40,443、实际 38,697；第 5 个请求估计 66,141。A 的 42,866 + B 的 42,634 + 66,141 > 120,000，B 被总上限拒绝；66,141 同样超过 B 自己的 60,000 单轮上限。
- 两臂各被拒绝 1 次 `concurrent_call_cap`（DSH 并行发起，未到 upstream），另各被预算拒绝 6 次。拒绝请求不产生 token，也不计为模型调用。
- 账本：`docs/joint/j2/reflex2/REFLEX2_HI2821_BUDGET.json`。没有未知 usage，没有按 SSE 估费的调用。

## 2.1 臂间对称性审计（运行后零调用复核）

审计对象是两臂已提交的 `run-config.json` 与三个真实请求 capture，不新增运行、不消耗模型调用。

- **配置**：除 `arm`、`runId`、`createdAt`、`patchSha256` 和两个 runtime injection 开关外，所有键相同；`corpus`（5 个 SHA256）、`factIndex`（`0c2a30c4…`）、`policy`、`model`、`workspaceFiles` 逐字节相同。`patchSha256` 不同仅因为 patch 内嵌了本臂的开关值。
- **请求**：三次真实请求的 system prompt（673 字符）、任务 prompt（73 字符）、7 个工具定义、`model`/`temperature`/`max_tokens`/`stream` 全部相同。
- **首个请求**：只归一化隔离工作区路径后，A/B 的请求体字节完全相同（归一化 SHA256 同为 `de9e5d1c7754349b…`）。
- **工具结果**：同一归一化下，三个请求的全部 tool 消息相同；`read` 结果分别为 31,571 与 30,760 字符，差异只有 `<path>` 头里的 14 个 runId 字符。
- **后续请求差异**：仅来自模型自己生成的内容/推理，以及它自己选择用绝对路径还是相对路径读取；这是模型行为差异，不是实验变量。
- **结论**：两臂配置对称，本轮唯一自变量是 runtime injection；审计明细见 `REFLEX2_REAL_AB_SYMMETRY.json`。

## 3. A 臂轨迹（runtime injection OFF）

- 首条用户消息建立任务模型：goal 71 字、11 个实体；任务 R1 Need 被 admitted。
- 3 个预测批次，共 15 条预测草稿（knowledge 模板），但因为 runtime gate 关闭，没有 Recall、没有候选池。
- 4 个 step 的 `runtime_injection_decision` 均为 `off`。
- 3 个真实请求的 memory block 均为 0；注入账本 0；工具序列为 `working_directory → glob → read ×4`。没有其他自动记忆路径。
- 4 个 step 后，第 5 个请求的 reservation 超过 60k，停止。

## 4. B 臂轨迹（runtime injection ON）

### 4.1 Need 与候选池

- 1 个任务模型；2 个预测批次；10 条 knowledge Need；任务 R1 Need 始终存在。
- 7 次 `fact_index_query`，bm25 索引 599 个唯一 Fact（619 行解析，20 个重复 F### 由注册表保留最新）；每次返回 64 条候选。
- step 2 候选池达到 **64 条、85,428 B**（soft 32 / hard 64 / max 131,072）；`reflex2_pool_served` 4 次，服务 3、7、8、8 条候选。
- 池统计在同一 step 记录 `added 558 / merged 594 / expired 862 / evicted 494`。这是高频重复查询/淘汰的聚合计数，说明池在剧烈 churn；运行日志没有逐候选的 enter/update/reject/reopen/evict 事件，因此无法还原每一条的生命周期。这是本轮证据缺口。

### 4.2 供给的知识是相关的

例如，step 2 为预测 Need 供给的候选包括：

- `F120`：保留 SLE 连接态、把 TSCH cell 叠在连接事件上的架构被硬件否掉；255 B 每事件恒 1 个 PDU，提供量 1/2/4/8 无差别，无线电调度权仍在控制器。
- `F124`：E2 唯一拦路石是控制器能否在应用指定的 ES 时刻发射，还是每次都被吸附到实测 326 计数 ≈ 40.8 ms 的固定准入栅格。
- `F086`：没有微秒/毫秒级的“停”就没有精确时隙边界；发完 DATA 想立刻转收 ACK 做不到。

也就是说，预测性 Recall 找到的内容正好覆盖 TSCH 精准定时判断的关键证据。问题不在“找不到”，而在“选择器不承认它覆盖了 Need”。

### 4.3 时间线（B）

| 时间（UTC） | 事件 |
|---|---|
| 12:57:14.338 | step 1 池评估：0 条 |
| 12:57:14.357 | step 1 pre-step：任务 R1 + 5 条预测 Need |
| 12:57:16.019 | 第 1 个真实请求；memory block 0 |
| 12:57:18.746 | 预测池命中 4 个 Need |
| 12:57:18.786 | 第 1 次 `reflex2_pool_served` |
| 12:57:18.830 | 任务 R1 Need `abstain_no_gap_coverage`（64 候选） |
| 12:57:18.864 | 预测 Need `abstain_no_gap_coverage` |
| 12:57:18.871 | step 2 决策（在被供给之后 85 ms） |
| 12:57:19.113 | 第 2 个真实请求；memory block 0 |
| 12:57:20.965 | 第 3 个真实请求；memory block 0 |
| 12:57:26.225 | step 4 决策；仍无注入 |
| 12:57:43.173 | 总 token 上限停止 |

召回并非“异步太晚”：候选在决策前 85 ms 已供给。真正原因是准入/选择。

### 4.4 为什么全 abstain

任务 R1 Need 的自然语言问题是整段任务 Prompt，focus 为 `Hi2821`，requiredAttribute 为 `definition`；预测 Need 则是模板化的“协议栈/架构/关键能力/在什么条件下”。选择器要求候选在实体与 gap 属性上覆盖这个 `definition`，而这些候选是观察/实验结论，不是 `Hi2821` 的词典式定义，于是全部 `abstain_no_gap_coverage`。

这暴露两个问题：

1. Need 的 focus/requiredAttribute 把“判断 TSCH 能力”错误降维成“定义 Hi2821”；知识需求本身没有形成正确的判断对象。
2. 预测模板把整段 Prompt 拼进问句，出现“在什么条件下 Hi2821 可以支持 结合项目已有的……？”，自然语言质量差，进一步污染检索与覆盖判断。

按用户第 3 节要求，本轮不开展新一轮 Need 算法优化；这里只记录真实影响。

### 4.5 交付与上下文

- 3 个真实请求的 memory block 全部为 0；注入账本 0；`injectedFactIds=[]`；无 duplicate injection。
- ContextEpoch 0；无 compaction；因此没有“跨压缩重复注入”样本。
- 首个请求均无记忆，A/B 都满足“首个 Agent 请求不得预加载记忆”。

## 5. 八个比较问题

| # | 问题 | 结论 |
|---|---|---|
| 1 | B 是否形成比局部工具事件更完整的知识需求？ | 形式上形成了 10 条预测 Need，但 focus/gap 错位，未形成可交付的知识需求。 |
| 2 | B 的候选池是否随调查变化？ | 是。0 → 64 条，4 次供给；但 churn 很大，且没有逐候选生命周期日志。 |
| 3 | 相关知识是否在关键技术判断前交付？ | 没有交付。候选在 step 2 决策前已供给了 F120/F124/F086，却全部 abstain。 |
| 4 | 模型是否正确使用注入知识？ | 不适用：注入为 0。 |
| 5 | B 是否减少重复资料读取/工具调用？ | 没有。A/B 都是 6 次工具调用，均读了 4 份文档；没有读 ledger/manifest 就被预算截停。 |
| 6 | B 是否产生更完整/准确/有证据的结论？ | 没有结论可比：A 空答案，B 只有 32 字中间句。 |
| 7 | B 是否引入过期、无关或错误历史知识？ | 没有注入，因此没有此类样本；这不能证明选择器不会引入。 |
| 8 | 成功完成任务的真实成本？ | 任务未成功。已花 85,500 token、6 次模型请求、12 次工具调用、72.483 s；无 embedding、无重试。 |

## 6. 独立技术评价

- 评价标准已在正式运行前冻结：`REFLEX2_REAL_AB_RUBRIC.json`，10 项，每项 0–2 分，满分 20；C4/C6/C7/C8 为关键项。
- 但两臂没有答案，无法对“RF 引擎/GLE Clock/40.8349 ms 栅格/RX admission/TSCH 分层”等评分。给不存在的答案打 0 会把预算失败误写成技术错误，因此本轮判定 `NOT_EVALUABLE`。
- 没有独立评审人；`independentReview.status=not_completed`。任何质量结论保持 provisional。

## 7. 最小修复回归（未改变生产算法）

- 零调用 suite：11/11 通过。`sameEpochDedup` 现在有真实 injection ledger：注入 1 条，`F-P6-COM15-A/B` 等 factIds 非空且唯一，`appendPendingCount=0`；step 4 不再重复注入。结果 `docs/joint/j2/reflex2/REFLEX2_ZERO_CALL_SUITE.json`。
- 历史 suite 保留为 `REFLEX2_ZERO_CALL_SUITE.historical-33aaa30.json`，SHA256 `5a6981ba…`，并明确不同运行批次，不覆盖历史。
- 持久化：schema-2 测试先写入 epoch 3 的快照（含 `compactionEpochs`、`lastCompactionEpoch`、injection `contextEpoch=3`），再从快照 restore，断言 epoch/compaction/injection epoch 全部保留且 `appendPendingRestored=false`；17/17 通过。这是 store/persistence restore 路径上的非零 Epoch 证明；零调用 `restart` 场景仍是同进程恢复（epoch 0），本轮没有启动第二个进程做 live restart，两者不混同。
- 归档关联：新增 `associationIsOriginalEvidence=false` 与独立 `factEvidence`；Topic 关联只作为发现线索，不冒充 Fact 原始证据。
- 候选池/运行时状态：候选行暴露 `factEvidence` 与 `associationIsOriginalEvidence`；面板把“池内资格 / 当前 Need 选择 / 上下文覆盖 / 实际交付”分开显示，历史关联与 Fact 原始证据分开显示；归档快照有独立提示，不再笼统显示“还没有运行时记录”。
- 预算加载与子上限：`j2-budget` 允许 `perRunMaxMemoryRetrievals=0`；保存的 4/80/240000/2400000 策略加载时不会被默认值放宽。`J2_BUDGET_SELFTEST_PASS`、`J2_PROXY_SELFTEST_PASS`、`J2_PROXY_CAPS_SELFTEST_PASS`——模型请求数、并发、tool/memory/prompt/completion 子上限在 proxy 入口实际拒绝（本轮 A/B 中 `concurrent_call_cap` 的 429 就是该入口生效的证据，不是事后审计）。
- 面板证据：`panel/task-model-actual.png`、`candidate-pool-actual.png`、`context-epoch-actual.png` 由 B 的归档审计重建；面板明确标注“历史快照，不代表本进程正在运行”。

## 8. 证据与限制

**已证明**：

- 隔离、模型、首个请求无记忆、预算拒绝、无自动重试、无 embedding 均可从 proxy/ledger/run 证据复核。
- B 的预测 Recall、候选池填充、pool serve、Need abstain、0 注入，均可从逐事件审计复核。
- A 的 runtime off 路径没有注入，也没有其他 memory 工具调用。

**未证明 / 不能声称**：

- 未证明 B 的任务收益，也未证明 A 更好；没有答案。
- 未证明注入会导致模型正确使用知识；注入数为 0。
- 未证明选择器会拒绝/接受真实正确知识；F120/F124/F086 是人工对照，不是运行时评审。
- 未做 live 进程重启：非零 Epoch 恢复只在 schema-2 单测的 restore 路径证明；零调用 restart 场景是同进程恢复且 epoch=0。本轮无 compaction，ContextEpoch=0，因此也没有跨压缩 Epoch 样本。
- 没有逐候选 enter/update/reject/reopen/evict 日志，只有聚合统计。
- 资料是冻结历史 Topic，不是当前 SDK/驱动源码，也不是硬件实测。

## 9. 生产边界

- 未连接或修改生产 1934/1939；未删除/重放 pending；未改 autoCapture；未重启用户 DSH；未部署生产 Reflex 2.0；未启用生产 Active/Tier2/L2/Canary/V4。
- 隔离 Active 只用于本轮 A/B；B 的 OpenViking baseUrl 是不可达的 `127.0.0.1:9`。
- 未刷写固件、未访问实际硬件。

## 10. 交付物

- `docs/joint/j2/reflex2/REFLEX2_REAL_AB_RESULTS.json`：两臂指标、停止原因、8 问、评估状态。
- `docs/joint/j2/reflex2/real-ab/REFLEX2_REAL_AB_EVIDENCE.json`：Need/候选/供给/请求哈希轨迹。
- `docs/joint/j2/reflex2/real-ab/EVIDENCE_MANIFEST.json` + `runs/A|B/`：结果、配置、answer、completion 记录、DSH stdout/stderr、audit、请求/响应 capture。
- `docs/joint/j2/reflex2/REFLEX2_HI2821_BUDGET.json`：预算账本。
- `docs/joint/j2/reflex2/REFLEX2_REAL_AB_RUBRIC.json`、`REFLEX2_REAL_AB_PRERUN.json`：运行前冻结。
- 面板：`docs/joint/j2/reflex2/panel/status.json` 与三张 `*-actual.png`。

## 11. 下一步（不自动开始）

1. 不把本轮当作 P7 通过，也不把它当作“无收益”证据；它是**预算截停 + 选择器 abstain** 的双重失败样本。
2. 若继续，需要用户明确新的预算与实验设计；当前 60k/run 对“读 4 份 220KB 文档再推理”的任务不够。只提高总预算、不提单轮预算，仍会在同一位置停。
3. 更值得先修的是 Need focus/gap 与选择覆盖：任务 R1 把“判断 Hi2821 能否支持 TSCH”降成“定义 Hi2821”，预测问句把整段 Prompt 拼进模板。该修复会改变产品行为，按本轮约束没有擅自开展。
4. P7 继续保持 NOT_VERIFIED，直到出现完整答案并由独立评审按冻结 rubric 评分。
