# E1 真实工作负载 Need Detection 基准（2026-12-01）

## 1. 目的与范围

m22514 的 E1 要求 Need Detection 的 Precision/Recall，并包含“未触发决策点”。此前只有 100 条合成场景（10 类 × 10，assistant_curated，100/100）。本基准补一组**真实会话**的决策点，检验检测器在真实消息与工具结果上的表现，不跑检索、不注入、不评价 Task Success。

## 2. 数据与采样

- 会话来源：本机 `~/.dsh/sessions`，由 `eval/freeze-e1-sessions.mjs` 按 workspace 每项目最多 4 个、15 KB–2 MB 抽样，冻结 32 个会话 / 8 个 workspace 到 `eval/session-ids-e1.txt`（SHA256 a8f928b4f16e912eca047ea4552caca46b2c007aabefd6ab1afa9fc231a00392）。
- 决策点：对每个会话重放 `stimuliFromEvents`，分别从 user-message 与 tool-result 池中按 `sha1(session#index)` 排序取前 30 个，共 60 个点。
- 检测器重放：`NeedDetector` + 生产 `normalizeConfig`（mode=shadow、project=openviking、scope=`viking://user/admin/memories/topics/openviking/`、decision.enabled=false、tier2.enabled=false），不调用 OpenViking、不注入。
- 标签：`eval/lib/need-labels.mjs` 的独立规则（`real-need-rubric-v1`），**assistant_curated，不是人审**。user-message 先排除 delegated/checkpoint、纯格式指令和 ACK，再按问题/纠正/历史/约束/缺口请求标 need；tool-result 只把 `isError` 标 need，成功结果不标 need。
- 结果：`eval/results/need-real-benchmark-20261201.json`（30,481 B，SHA256 ad8079388f7711102733ada4f53a343591f9c2443cc8e30a19dc18b2596e3872）。

## 3. 结果

| 类型 | 样本 | TP | FP | FN | TN | Precision | Recall |
|---|---|---|---|---|---|---|---|
| user-message | 30 | 8 | 0 | 0 | 22 | 1.00 | 1.00 |
| tool-result | 30 | 2 | 0 | 0 | 28 | 1.00 | 1.00 |
| 合计 | 60 | 10 | 0 | 0 | 50 | 1.00 | 1.00 |

- 正例分布：user 8 条（问题 7、约束 1）；tool 2 条，都是真实 `isError`（`working-directory: directory does not exist`、`code run failed (exception): ToolCallError`）。
- 负例：user 22 条（18 条 delegated/checkpoint、4 条普通陈述），tool 28 条成功结果。
- 未触发的决策点：22 条 user 负例与 28 条 tool 成功结果均未产生 need，包含 delegated 任务 brief、格式指令、ACK 与普通成功读取。

## 4. 过程中发现并修复的误触发

首版口径把“investigative success”也标为 need，得到 tool recall 0.2（8 个假阴性）；核对后确认这些只是成功读取源码/配置，并不代表缺少知识，属于标签过宽，已改为只标 `isError`。

改为保守口径后出现 2 个真实 FP：两个会话的 `run_code` 成功返回 `{"recorded":true}`，R13 仍按 `successNovelty` 建立 knowledge/definition need。修复：

- `core/need/signals.mjs` 新增 `isStatusOnlyOutput(text)`，识别 ≤3 键、值为 boolean/number/null/短字符串的纯状态 JSON；并把 recorded/updated/success/status 等状态词加入通用实体过滤。
- `core/need/detector.mjs` 的 R13 增加 `!isStatusOnlyOutput(s.text)`。
- `test/unit/detector.test.mjs` 新增用例：`{"recorded":true}` 不产生 need；真正的配置事实仍产生 R13。
- 复跑后 60/60 全部一致。该修复是在观察到 FP 之后做的，因此这组 1.00 不是独立盲测结果。

## 5. 限制（必须与结果一起引用）

1. 标签由规则生成（assistant_curated），不是人审；规则与检测器共享“问题/错误”直觉，存在相关性偏差。
2. 60 个点只有 10 个正例，tool 正例只有 2 个真实错误；不足以估计稀有事件召回率，也不能外推到生产流量。
3. 会话来自本机开发/诊断负载（8 个 workspace），delegated brief 占 user 负例 18/22；不代表普通用户任务分布。
4. 这是离线重放，不是 DSH 真实执行；不测候选检索、注入、OTR 或 Task Success。
5. 结果只回答“规则口径下是否该建 need”，不证明 need 内容、gap 类型或后续注入正确。

## 6. 复现

```powershell
cd D:/OpenVikingData/dsh-memory-reflex
node eval/freeze-e1-sessions.mjs
$env:EVAL_SESSION_IDS_FILE="eval/session-ids-e1.txt"; node eval/run-need-real-benchmark.mjs
node eval/run-need-benchmark.mjs   # 合成 100 点回归，仍 100/100
node --test test/unit/need-labels.test.mjs test/unit/detector.test.mjs
```

## 11. 53 个真实会话的扩展复跑（2026-12-03）

32 会话版本的 60 个点全部正确，但样本正例只有 10 个，不能说明“真实工作负载下稳定”。把冻结样本扩到 `eval/session-ids-e1-64.txt`（53 个会话 / 7 workspace，15 KB–8 MB），按同一 `real-need-rubric-v1` 取 60 user + 60 tool，实际得到 46 个会话、106 个点（46 user / 60 tool）。

**第一次结果：precision 0.75 / recall 0.818**（3 FP、2 FN）。逐条归因后发现两类问题，都不是“规则又坏了”：

1. **harness 与生产不一致**：runner 的 `newEntities` 没有 `isIdentifierLike` 与文件扩展名过滤，文件/JSON 转储里的 `NO_VENDOR_PLAN.md`、`T001` 被当成新实体；错误实体走 `extractEntities` 而不是生产的 `pickErrorFocusEntities`，真实错误因 focus 被过滤而无法准入。把 `isIdentifierLike` 提到 `core/need/signals.mjs` 共用，runner 复刻生产的实体过滤、`toolQuestion` 与错误 focus。
2. **R13 在真实负载上净负**：对齐后仍有 2 个 FP，都是成功的文件/JSON 转储触发 R13（`knowledge/condition`），且占满 open-need 配额，把同会话的真实错误挡成 `cap`。53 个会话里 R13 的 TP 为 0。改为 `need.successfulToolObservation` 默认 **false**（保留开关，D-151），E1 的 FP 归零。

**第二次结果：precision 1.00 / recall 0.909**（10 TP、0 FP、1 FN、95 TN）。唯一 FN 是同一工具在 2 步内的第二个语法错误，被 `duplicate_failure` 去重——这是产品有意的失败去重，不是检测漏判。基准现在把 `suppressed` 单独记账：

| 口径 | 点数 | TP | FP | FN | precision | recall |
|---|---|---|---|---|---|---|
| 原始标签 | 106 | 10 | 0 | 1 | 1.00 | 0.909 |
| 去重调整（排除 1 个 duplicate_failure） | 105 | 10 | 0 | 0 | 1.00 | 1.00 |

同时修掉一个基准保真度缺陷：E1 不跑注入闭环，need 永远不会 satisfied；若沿用生产的 `maxOpen=4`/`needThrottlePerTurn=4`，这些生命周期缺失会被记成检测 FN（本样本中确有 3 条 R3 以 `cap` 被拒）。E1 现在把两个准入上限放到极大，准入调度改由 E6/Shadow 度量。

**回归**：合成 E1 仍 100/100；标准 507 tests（489 pass + 18 skipped）；full live 507/507（首次并行启动时 Fact API 1946 出现一次 `/v2/health` 超时，重跑通过）。

**限制**：53 个会话仍来自本机开发负载；标签是 `assistant_curated` 规则生成，不是人审；正例 11 个（10 + 1 去重），recall 的置信区间很宽；不对检索/注入/OTR/Task Success 下结论。
