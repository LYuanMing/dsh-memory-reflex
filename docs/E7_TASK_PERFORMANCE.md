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
  - **D 每次工具后无差别检索**：eval-only probe `probe/indiscriminate-recall.mjs`，每次 `tools/result` 后用工具名+结果前 300 字查真实 OpenViking find（top5、read_content），把最多 5 个 topic 的原始片段（每个 400 字）在下一次 pre-step 注入；没有 Need 检测、grounding、Memory Gain 或预算。该 probe 不进入生产。
  - **P Proposed Reflex + Memory Gain**：与 B 相同，但显式设置 `select.knowledgeWeight: 0.2`（B 使用默认 0），用来观察已知重叠竞争下的增益项；仍走 active + FactIndex。
- 评分：`eval/lib/answer-match.mjs`（grader `answer-match-v2`）：先做文本包含，再做数值等价（`0` 与 `0.0`、千分位同值）；T3/T4 按审计标为 ambiguous，不计 success；T6 是 grounding failure 对照，若答出 1933 记 unexpected_success。2026-12-02 之前 runner 只有字符串包含，数值改判藏在 summarizer 里，见 §10。

## 2. A vs B（9 任务）

| arm | 任务 | success | wrong | ambiguous | failure_grounding | 非零退出 | 有注入的会话 | p50 ms | p95 ms |
|---|---|---|---|---|---|---|---|---|---|
| A 无记忆 | 9 | **0** | 6 | 2 | 1 | 0 | 0 | 35,114 | 146,368 |
| B Reflex active | 9 | **5** | 1 | 2 | 1 | 0 | 6 | 26,441 | 130,520 |
| D 每次工具后检索 | 9 | **0** | 6 | 2 | 1 | 0 | 7 | 40,749 | 57,721 |
| P Proposed + Memory Gain | 9 | **5** | 1 | 2 | 1 | 0 | 6 | 25,992 | 102,855 |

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
- D 0/9：每次工具后确实检索并注入了原始 topic 片段（7 个任务有注入，部分任务因模型重复调用工具而注入 2 次），但没有一次 success；注入的片段与问题属性不对齐，模型仍答错。这说明“有检索/有注入”本身不等于任务收益，Need/grounding/Gain 的克制是必要的。

## 3. C 官方 Auto Recall（9 任务，2026-12-02 补齐）

| task | 期望 | C 答案 | C 结果 | 耗时 |
|---|---|---|---|---|
| T1 | 6000 | 0 | wrong | 80,882 ms |
| T2 | 300 | 未找到 timeout 记录 | wrong | 106,164 ms |
| T3 | ambiguous（owner 错误） | 10000 | ambiguous | 141,657 ms |
| T4 | ambiguous（5.0/30.0 并存） | 30 | ambiguous | 144,048 ms |
| T5 | 0.0 | （空） | empty / timeout | 200,050 ms（200 s 上限） |
| T6 | 8080 | 9248 | failure_grounding | 56,179 ms |
| T7 | 50000 | 100 | wrong | 47,229 ms |
| T8 | 4000 | 10000000 | wrong | 110,944 ms |
| T9 | 4096 | 未找到 max_input_tokens | wrong | 65,243 ms |

- C **0/9 success**（wrong 5、ambiguous 2、failure_grounding 1、empty/timeout 1），p50/p95 106,164/200,050 ms。
- 分两批跑（2026-12-01 三个 + 2026-12-02 六个），同一 prompt 模板、同一模型、同一 1934 只读后端；合并结果 `eval/results/task-performance-c-20261202.json`，来源写在 `mergedFrom`。
- 官方 Auto Recall 在这 9 个域配置问题上都没有把期望事实带进模型上下文；T6 的 grounding failure 与 Reflex 的 `gap_not_covered` 同源（“健康检查端口”不在事实字面里），T5 超过 200 s 上限。
- 原因未进一步归因：官方 recall 使用 profile/peer scope、query expansion 与去重策略，和 Reflex 的 topic/fact 路径不同；本次只证明“官方 Auto Recall 单臂在这 9 个任务上不够”，不证明官方插件整体无效。
- 每任务一次，未做显著性检验；A/B/D/P 同样。

## 4. D 每次工具后检索（9 任务）

- D 0 success、6 wrong、2 ambiguous、1 failure_grounding；7 个任务有注入；p50/p95 40,749/57,721 ms（比 A/B 更慢，因为每次工具结果后都同步等一次 find）。
- 注入内容是 topic 原始片段，不是事实级选择；例如 T1 注入的是 ops-handbook 等片段，没有 Phase 4.2 的 `max_tokens=6000`，模型仍答 1024 或“未明确显示”。
- 这个臂是 m22514 的 D 基线（每次工具后检索），不是生产模式，也不是“官方+主动检索”；它证明无差别检索没有带来本 pilot 的任务收益。

## 5. P Proposed Reflex + Memory Gain（9 任务）

- P 与 B 在这 9 个任务上的结果与注入事实完全相同：success 5（T1/T5/T7/T8/T9）、wrong 1（T2）、ambiguous 2、failure_grounding 1，6 个会话有注入；T1/T5/T7/T8/T9 注入的 fact id 与 B 逐一相同（Ff9484cc511/F229d0ca2b0/Fcae1c73ada/F457d041cbd/Fe73434b8b8）。
- 说明本 pilot 没有触发“已知重叠/多组竞争”，`knowledgeWeight: 0.2` 没有改变决策；不能据此评价 Memory Gain 增益项的有效性，只能记录为“本组任务上与 B 等价”。
- P 的 p95 102,855 ms 高于 B（130,520 ms 其实更高，p50 25,992 vs 26,441），差异主要是模型/运行噪声；单样本不能比较延迟。

## 6. 指标解释

- **Task Success**：A 0/9、B 5/9、P 5/9、D 0/9、C 0/3（C 子集）。
- **Wrong Decisions**：A 6、B 1（T2，无注入后的幻觉）、P 1（同为 T2）、D 6；T6 是预期的 grounding failure。
- **必要事实召回**：B 的 5 个 success 均注入了期望事实；T4 注入了同一 ambiguous 事实；T2/T3/T6 未注入。
- **已知知识抑制**：本 pilot 没有多轮/已知上下文，未测。
- **按时召回/重复工具/总 token**：未测。DSH 未向 harness 暴露 token usage；耗时只作代理指标。D 的审计显示部分任务模型重复调用 `working_directory`，导致 D 注入 2 次；B/A 未统计重复工具。
- **历史利用率**：未测（单轮任务）。

## 7. 限制（必须与结果一起读）

- 每个任务每臂只跑 1 次，模型 4B，温度等未固定；不是盲测、不是人审、不是统计显著。
- D 是 eval-only probe，注入的是 topic 原始片段而非事实级块；它只代表“无差别检索”这一基线，不代表其他 D 实现。
- P 与 B 在本 pilot 上没有差异；没有已知重叠/多组竞争样本，不能证明 Memory Gain 增益项有效或无效。
- 9 个任务中 T3/T4 本身 ambiguous、T6 是 grounding failure 对照，只有 6 个任务可计入 success/wrong 的严格比较；B 在这些任务上是 5/6（T2 wrong），A 是 0/6。
- C 是 9 个任务、1 个超时（T5 200 s）；0/9 只能说明该臂在这组任务上不够，不能当官方插件整体结论。
- D 在 7/9 任务有注入但 0 success；不能据此说“检索无用”，只能说明本 pilot 的无差别 topic 片段注入没有收益。
- 任务与期望由 assistant 审计/整理（T1/T5/T2 有历史审计，T7–T9 取自 v2 快照当前事实），不是独立标注。
- 未测 token 成本、重复工具、历史利用率与长任务收益。
- 生产 Active/Tier2 仍关闭；这不是放行证据。

## 8. 结论

在本 pilot 的 9 个真实配置问题上：无记忆 A 0/9；Reflex active B 5/9（严格可比的 6 个任务中 5/6），且 5 个 success 都注入了期望事实；Proposed + Memory Gain P 与 B 完全等价（同样 5/9、同样注入事实），本组任务没有触发增益项差异；每次工具后无差别检索 D 0/9（7 个任务有注入）；官方 Auto Recall C 在 9 个任务上 0/9（wrong 5 / ambiguous 2 / failure_grounding 1 / timeout 1），明显更慢。结果支持“执行期事实级注入、且只在有覆盖时注入”的方向；无差别检索本身不够。样本太小、非盲测，不能当生产能力或统计结论。

## 9. 证据

- 任务集：`eval/task-performance-cases.json`。
- A/B 原始：`eval/results/task-performance-ab-20261201.json`；汇总 `eval/results/task-performance-ab-20261201.md`。
- C 原始：`eval/results/task-performance-c-20261202.json`（9 任务合并；来源 `task-performance-c-20261201.json` + `task-performance-c-20261202-rest.json`）。
- D 原始：`eval/results/task-performance-d-20261201.json`；汇总 `.md`；eval-only probe `probe/indiscriminate-recall.mjs`；D 审计 `_work/task-performance/d-arm-<task>/d-arm.jsonl`（本机，未入库）。
- P 原始：`eval/results/task-performance-p-20261201.json`；汇总 `.md`；审计 `_work/task-performance/proposed-<task>/decisions.jsonl`（本机，未入库）。
- 运行器：`eval/task-performance.mjs`；汇总器 `eval/summarize-task-performance.mjs`。
- B 审计：`_work/task-performance/reflex-<task>/decisions.jsonl`（本机，未入库）。
- 评分器：`eval/lib/answer-match.mjs`（`answer-match-v2`）；重评工具 `eval/regrade-task-performance.mjs`；五臂重评结果 `eval/results/task-performance-*-regraded.json` 与同名 `.md`。

## 10. 可复现性检查与评分器 v2（2026-12-02）

### 10.1 评分器缺陷与修复

旧 `eval/task-performance.mjs` 用字符串包含判定（`answer.includes(expected)`），所以 B/P 的 T5 答案 `0` 对期望 `0.0` 被判 wrong；`eval/summarize-task-performance.mjs` 事后偷偷把数值命中的行改判 success，于是 JSON 与 md 长期不一致，同一份运行能给出两种计数。

新增 `eval/lib/answer-match.mjs`：

- `numbersIn` 去掉千分位后提取数字；`matchAnswer` 先文本包含，再数值等价（`0` = `0.0`，`3,000` = `3000`）。
- `gradeOutcome` 保留协议标签：`ambiguous` 恒为 ambiguous，`failure_grounding` 任务答对只记 `unexpected_success`。
- runner 与 `eval/regrade-task-performance.mjs` 共用同一函数；summarizer 不再改判，遇到未重评行（缺 `matchRule`）直接抛错。

重评五臂：只有 B 与 P 的 T5（wrong→success）各 1 行变化，A/C/D 0 行。表 2 的 success 计数不变（旧 md 已被 summarizer 改判过），但 JSON、md、manifest 现在一致。

### 10.2 复跑（temperature 0）

- 模型：`qwen3.5:4b-32k-t0`（`FROM qwen3.5:4b-32k`，`PARAMETER temperature 0`，`num_ctx 32768`）；runner 新增 `EVAL_TP_MODEL` / `EVAL_TP_MODEL_NAME` 覆盖生成 patch 中的模型 id。
- 同 9 任务、同 prompt、同真实 OpenViking、同 A/B 两臂，输出 `eval/results/task-performance-ab-t0-20261202.json`（重评后 `-regraded.json`）。

| 臂 | 两次运行 outcome 一致 | 答案文本一致 | flips | 本次 p50/p95 ms |
|---|---|---|---|---|
| A 无记忆 | 7/9 | 0/9 | T2、T5：wrong → empty（240 s 超时） | 52,677 / 240,095 |
| B Reflex active | **9/9** | 5/9 | 无 | 29,787 / 64,652 |

- B 两次运行的判定完全相同：T1/T5/T7/T8/T9 success、T2 wrong、T3/T4 ambiguous、T6 failure_grounding；注入任务也同为 6 个（T1/T4/T5/T7/T8/T9）。
- 但 B 的答案文本只有 5/9 相同，说明“答对”稳定、措辞不稳定，不能拿答案字符串做二次判定。
- A 的 2 个差异是延迟上限造成的空答案，不是知识行为翻转；A 在两种采样下都是 0 success。

### 10.3 限制

单次复跑、9 个任务、一个 4B 模型；temperature 0 只降低采样方差，不保证跨硬件/跨 Ollama 版本确定；结论只支持“B 臂在这组任务上判定稳定”，不能外推统计显著性或生产质量。

## 11. 独立 held-out 配置问题（2026-12-03）

为检验 E7 结论不是只在 9 条开发任务上成立，事后另写 8 条配置问题（`eval/task-performance-heldout.json`），未参与选择规则调参；期望值来自 `dsh-plugin-config.md` 的 F004/F016/F020，并确认这些键没有更新的取值。

| 任务 | 问题 | 期望 | A（无记忆） | B（Reflex active） | B 注入事实 |
|---|---|---|---|---|---|
| H1 | recallCompressTimeoutMs 的当前生效值 | 110000 | 1000（错） | 110000 | F004 |
| H2 | captureTimeoutMs 的当前生效值 | 60000 | 未给出数值（错） | 60000 | F004 |
| H3 | recallTimeoutMs 的当前生效值 | 120000 | 5000（错） | 120000 | F016 |
| H4 | captureToolMaxChars 的当前生效值 | 100000 | 拒答/追问（错） | 100000 | F020 |
| H5 | captureMaxLength 的当前生效值 | 50000 | 25（错） | 50000 | F020 |
| H6 | recallMaxTokens 的当前生效值 | 6000 | 未找到（错） | 6000 | F020 |
| H7 | recallDedupTurns 的当前生效值 | 3 | 无法确定（错） | 3 | F020 |
| H8 | timeoutMs 的当前生效值 | 30000 | 目录路径（错） | 30000 | F016 |

- **修复前**（H1–H4）：B 臂 0/4，且 4 个会话都没有注入。H1 的审计显示期望事实 `F41849f5df6`（F004）已经是候选第 1 条，却被 `gap_not_covered` 拒绝：问题里的「当前生效值」被当成属性名，事实只写 `recallCompressTimeoutMs=110000`，字面不含「当前生效值」。
- **修复**：`core/select/grounding.mjs` 的 `cleanAttribute` 去掉「当前/实际/生效/有效」这类值限定词，退回 `structure.requiredAttribute`；单 token 的「当前值/实际值/生效值/有效值」也按通用值问题处理（要求事实里有实际绑定）。
- **修复后**：H1–H8 B 臂 8/8 成功、8/8 会话有注入、注入事实与期望一致（H5–H8 仍注入 F020/F016 的正确键值，多键事实没有串值）；A 臂 0/8。B p50/p95 23,886/42,320 ms，A 130,266/175,915 ms。
- 回归：E3 78/78、E4 80/80、E5 40/40；标准 513（495 pass + 18 skipped）、full live 513/513。
- **五臂补充（2026-12-03 晚）**：A 0/8、B 8/8、C（官方 @openviking/dsh-memory-plugin 0.5.42，autoRecall=true、autoCapture=false）1/8（5 次 240 s 超时、2 次答错，p50 240,044 ms、p95 240,087 ms）、D（每次工具结果后注入 5 条原始 topic 片段）0/8（8/8 注入，答案多为 500/100 等旧值或明确不知道，p50/p95 33,619/70,514 ms）、P（B + knowledgeWeight 0.2）8/8（8/8 注入，p50/p95 17,872/43,694 ms）。C 唯一成功是 H7；D 与 B 注入量相近却全错，说明“有注入”不等于有帮助，选择性事实注入才是本组差异来源。
- 证据：`eval/results/task-performance-heldout-20261203.json`（28,864 B，SHA256 `749d4c8a…71c01`）、`.md`（1,935 B，`5267a4f7…f295c`）、用例 `eval/task-performance-heldout.json`（2,099 B，`ae78d819…42273`）；修复前对照 `task-performance-heldout-ab-20261203.json`（14,931 B，`13117ee2…57cb`）；修复后 B `task-performance-heldout-b-fixed-20261203.json`（6,583 B，`e11936ae…745a`）；H5–H8 原始运行 `task-performance-heldout2-ab-20261203.json`（13,593 B，`12ad41d7…b82cd`）；测试 `docs/evidence/tests-full-20261203g.txt`、`tests-full-20261203h.txt`。
- 限制：8 条任务、一个 4B 模型、assistant_curated 标签；held-out 只是“写规则时没用过”，不是盲测或人审；H1–H4 的修复是在看到首轮失败后做的，属于 before/after 而非随机对照；不能外推生产质量。

## 11. 后端交叉：FactIndex 8/8 vs KSC v2-only 3/8（2026-12-03）

- 目的：把同一 8 条 held-out 任务的 B 臂从“实验 FactIndex（BGE-M3+BM25+RRF，覆盖生产 topics）”换成“只启用 Fact API v2（隔离 1946，registry joint-registry-3 + ksc-snapshot-1）”，测真实 KSC 后端对任务成功率的影响。factIndex.enabled=false；其余配置、prompt、模型 qwen3.5:4b-32k 不变。
- 结果：**B-v2 3/8 success、5/8 wrong、0 ambiguous**；p50/p95 60,986/112,490 ms。H1–H3 成功（110000/60000/120000），H4–H8 错（1000/4096/4096/0/目录字符串）。
- 关键：H1–H3 唯一注入的事实来自 **评测自生成的 topic** `task-performance-e7.md`（内容列出 H1–H4 的期望值），不是权威配置事实；H4–H8 没有任何注入（ledger 0 条），模型只能猜。也就是说 3/8 的成功来自评测污染，0/8 来自权威事实。
- 对照：同一任务 B（FactIndex）8/8、8/8 注入且事实与期望一致；D（每次工具后注入原始片段）0/8；C（官方 Auto Recall）1/8。
- 结论：当前 KSC v2 是身份/生命周期/资格后端，不是候选召回引擎；在真实快照上它的词项检索与 unknown 断言无法把配置事实带回。FactIndex 仍是工作召回路径；两者不是可互换的“二选一”。
- 限制：8 条任务、单模型、assistant_curated；B-v2 只关 FactIndex、未做 B-v2+FactIndex 组合；“3/8 来自污染”是逐条 ledger 审计，不是统计归因。
- 证据：`eval/results/task-performance-heldout-factapi-v2-20261203.json`（14,030 B，SHA256 `200f5ab6…92bfb`）；审计目录 `_work/task-performance/reflex-H*-factapiv2`；脚本 `eval/task-performance.mjs`（新增 EVAL_TP_B_PATCH / EVAL_TP_RUN_TAG）；D-159。

## 12. 组合臂：FactIndex + Fact API v2（2026-12-03）

- 目的：同时启用工作路径 FactIndex 与可选 Fact API v2，检验双路召回是否保持任务成功率，以及可选源是否会拖慢或挤占基路径。
- 首跑 7/8；H6 在 step 2 无候选。审计显示 Fact API 3 s 超时触发单一 `Promise.all` 预算，把已经完成的 FactIndex 结果一并丢弃。
- 修复：`core/runtime/recall.mjs` 逐源预算（慢源只丢自己，写 `recall_extra_late {source}`）；`retrieval.factIndex.budgetMs` 默认 1500 ms、`retrieval.factApi.extraBudgetMs` 默认 500 ms；`mergeRanked` 给 `origin=fact-api` 的候选 25% 配额（本轮未触发）。
- 复跑：**8/8 success**、8 次注入、1,770 tokens、p50/p95 34,311/66,812 ms；所有注入事实来自 `topics/openviking/dsh-plugin-config.md`。
- 限制（关键）：隔离 1946 的 v2 搜索耗时 879–1,132 ms，超过 500 ms 预算，8/8 任务 v2 全部迟到，`fact_api_query` 0 次，无 v2 断言进入候选；因此这是“组合配置不拖累 FactIndex 基路径”，不是 v2 召回增益。要测后者需提高预算并接受最多约 1.2 s 的发布延迟，或改造为渐进发布；两者都未做。
- 证据：`docs/evidence/TASK-PERFORMANCE-HELDOUT-FACTINDEX-V2-20261203.json`（SHA256 `3769417c…8ffe7`）；D-161。

## 13. 渐进发布：基路径先发布、可选源后合并（2026-12-03）

- 目的：不靠压低可选预算，而是让 base Topic 立即可用、FactIndex 到达即合并、v2 最后合并，检验提高 v2 预算后是否仍保持 8/8。
- 实现：`RecallScheduler.schedule` 新增 `progressive`/`onPartial`；每个来源独立 `onPartial`；app 的 `publishReady` 在 partial 阶段跳过慢的 successor 解析。
- 结果：8/8 success，p50/p95 35,110/49,950 ms；16 次 partial 发布 97–308 ms（Topic ~100 ms、FactIndex ~200–300 ms），v2 不再阻塞首次候选发布。
- 负结果：v2 仍 8/8 `fact_api_failed`（4 s 可选预算、客户端 8 s 上限），0 次 query、0 条 asrt 候选；直接请求短查询 0.1–1.3 s、H6 长查询 5.1–6.3 s，说明是长查询检索成本接近上限，不是选择算法。
- 证据：`docs/evidence/TASK-PERFORMANCE-PROGRESSIVE-20261203.json`（SHA256 `9fafc3f1…5650`）；D-162。

## 14. Fact API v2 结果上限 10（2026-12-03）

- 诊断：`GET /v2/assertions` 的耗时随返回断言数增长——同一长查询 limit=40 为 9,164 ms、10 为 1,958 ms、3 为 845 ms、1 为 526 ms。默认 `maxFacts: 40` 是 v2 在 8 s 上限内失败的直接原因之一。
- 修改：`retrieval.factApi` 默认 `maxFacts` 40→10、`timeoutMs` 1200→8000（v2 只为资格/后继/少量补充，不承担批量候选召回）。
- 复跑 8 条 held-out：**8/8 success**，8/8 任务 `fact_api_query returned=10`、0 次 `fact_api_failed`，v2 partial 4.2–5.7 s；总耗时 15–36 s。
- 关键限制：8 条注入仍全部是 base Topic 事实（`F41849f5df6`/`F3e8b92eae4`/`F54971e3e0d`），**0 条 asrt 被选中**——本实验只证明“v2 在预算内可用、不拖累基路径”，不证明 v2 召回增益。
- 证据：`docs/evidence/V2-LIMIT10-HELDOUT-20261203.json`；结果 `eval/results/task-performance-heldout-v2-limit10.json`（SHA256 `36030d1f…a695`）；测试 524（标准 506 pass + 18 skipped、live 524/524）证据 `tests-full-20261203w.txt`/`tests-full-20261203x.txt`；D-163。

## 15. v2 候选身份与来源归因（2026-12-03）

- `fact_api_query` 现在记录最多 10 条返回断言的 id/nativeId/uri/lifecycle/eligibility/origin；`pre_step_decision` 记录 `candidateOrigins` 与 `selectedOrigins`。
- H6 真机：v2 返回 10 条（全部 unknown/conditional），候选 54 topic + 10 fact-api，**选中 1 条 topic、v2 选中 0**。
- 污染观察：v2 候选中出现 `coverage-external-review.md`（评测自生成 topic）的断言；虽未获胜，但说明 v2 候选池在 limit 10 下仍可能携带评测内容。
- 证据：`docs/evidence/V2-ATTRIBUTION-H6-20261203.json`；D-164。
