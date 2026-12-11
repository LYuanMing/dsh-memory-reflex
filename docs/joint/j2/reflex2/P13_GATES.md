# P13 启动门禁：7/7 证据

范围：只做启动门禁，不改核心架构，不启动真实模型运行。真实 completion = 0、embedding = 0；未触碰生产 1934/1939、pending、autoCapture、Memory OS 写入/索引。

## 1. read / grep 超限保护（真实 DSH headless）

证据：`_work/p13/gate-a4/result.json`，`test/e2e/p13-guard-headless.mjs`，Mock Provider 驱动的 7 个请求。

| 检查 | 结果 |
|---|---|
| read >300 行拒绝 | 是：`read limit must be between 1 and 300` |
| 被拒 read 的内容未进入请求 | 是：请求中无 “第 500 行” |
| read >8192 字节拒绝 | 是：`requested read range exceeds 8192 bytes` |
| 单行超长不能绕过 | 是：宽文件 3,000 个中文字符 = 9,000 UTF-8 字节，字符数 <8192 但仍被拒 |
| UTF-8 中文按字节计算 | 是：`byteCapProvesUtf8=true` |
| grep 独立限制 | 是：`memory_grep` 可用，最多 20 条/8192 字节 |
| 被拒后能继续调查 | 是：改用 `memory_grep` 定位，再用 40 行分页 read 继续 |
| 被拒/截断不标记为完整阅读 | 是：两次拒绝均记录为 execution observation；无 Need、无注入 |

12/12 检查通过。

## 2. P12 Runner 两臂配置与冻结资料

证据：`P13_RUNNER_FREEZE.json`，`eval/reflex2-p13-runner.mjs --arm A|B --prepare-only`。

- Prompt SHA256 `f855af4a7ca760d60602c4fff95b66e1ae55d322115684f38e748fcfc09d0b26`。
- 5 份资料 SHA256 与 P12 task 一致（见 freeze.corpus）。
- Rubric 8 项 / 16 分，SHA256 见 freeze.rubric。
- A：memory_recall ON、Runtime OFF、opportunity delivery false；B：memory_recall ON、Runtime ON、delivery true。
- 两臂各自 fresh stage / workspace / DSH_HOME；A/B patch SHA 不同；无 `experiment` oracle；预算账本尚未创建。
- 事实索引用语义摘要冻结：599 facts，`factsSha256=e1b55fef…`；文件级 hash 会因 `FactIndex.save` 重写 `updatedAt` 而变化，不作为完整性依据。

## 3. 完整 Mock 工具序列与累计 Token

证据：`_work/p13/gate-c/result.json`，`test/e2e/p13-budget-sim.mjs`。

序列：memory_grep → read 40 行 → read 40 行 → memory_recall → 最终回答；B 配置（Runtime ON、主动 Recall ON、自动检索 ≤12、guardrails ON）。

| 请求 | prompt tokens | 增量 | 预留 completion | 累计 |
|---|---|---|---|---|
| 1 grep | 7,162 | 7,162 | 300 | 7,462 |
| 2 read | 7,358 | 196 | 300 | 15,120 |
| 3 read | 9,329 | 1,971 | 300 | 24,749 |
| 4 recall | 9,424 | 95 | 300 | 34,473 |
| 5 final | 10,182 | 758 | 4,096 | **48,751** |

- 累计 48,751 ≤ 60,000；final prompt + 4,096 = 14,278 ≤ 60,000；headroom 11,249。
- 每次 prompt 都是完整历史（增量列只用于展示增长）；请求数 5 ≤ 20。
- 本次序列 Reflex 自动检索发生（recall_used=1、pool_served=11），但选择全部 `abstain_no_gap_coverage`，**实际自动注入 0 条**。这是 B 臂在本序列上的真实信号，不是预算失败；headroom 可容纳约 2–3 条注入，但未证明。

## 4. 最终回答预留

- 第 5 请求 prompt 10,182 + 4,096 = 14,278，远低于 60,000。
- 预算控制器仍按 60,000/20/40/15min 的子上限执行；最终回答不会被“读完资料后没预算”截断。
- Mock 估计器为保守的 `estimateText`（中文 1.1 token/字，其他 1/4），计入 tools schema 与完整 messages；不是 provider 精确计数。

## 5. 隔离与安全边界

- A/B stage、workspace、DSH_HOME 三者均不同（freeze.isolation 全 true）。
- `j2-fs-guard.cjs` 存在于两臂 stage；denied roots 包含 `D:/OpenVikingData`、`~/.dsh`、`~/.ssh`、`~/.aws`、`~/.openviking`。
- 不访问生产 pending、写入接口、其他实验臂或隐藏评价材料；不启用生产 Active/Tier2/L2/Canary/V4。
- 实际隔离探针：`eval/p13-permission-probe.mjs`，两臂结果 `docs/joint/j2/reflex2/p13/permission-probe.json`；隐藏 rubric、凭据、OpenViking 配置均 EACCES，stage 探针文件可读。

## 6. 进程操作纪律

- 本轮所有 harness 只终止自己 spawn 的 Mock Provider PID；没有按进程名批量终止。
- P13 脚本中不存在 `Stop-Process -Name` / 按名称终止 Harness 的操作。
- 明确规则：只允许在确认 PID、端口、工作目录归属后定向处理；真实运行前先检查桌面 DSH 与隔离 Harness 健康状态，不做批量清理。

## 7. Readiness 与交付物哈希

- `JOINT_READINESS.json` 的 deliverables 哈希在提交前逐项重算并校验 0 不一致。
- 本轮新增：P13_RUNNER_FREEZE.json、P13_GATES.md、gate-a4/gate-c 结果、p13 harness/mock、候选保护价值统计。

## 7b. 回归

- `npm test`：841 tests / 822 pass / 0 fail / 19 skipped。
- P6 zero-call suite：11/11，P13 批次 SHA256 `a0e5484f40e58ff09c9dac94e5b017bc792c0a1dff15b2a2da909f17abafb3df`（2026-12-11T05:46Z）。P8/P12 批次 hash 不再复用。

## 8. 非门禁发现

- 候选保护价值比：45 条 protected 中 6 条对当前 11 个 Need 有覆盖/决策价值，**13.3%**。保护确实偏宽；P13 按要求只增加统计、不改核心规则。后续可在不扩大架构的前提下加“决策价值排序 + protected 容量上限”，但不在本轮实施。
- 预算模拟中 B 臂自动注入为 0；这提示当前任务上自动 Reflex 可能不产生增量。真实实验应如实接受该结果。
