# Task Success Pilot — 本地真实模型 A/B（2026-12-01）

## 1. 范围

> **2026-12-01 标签审计与修复后复跑**：原始 T2（timeout=900）与 T3（OpenViking commitTokenThreshold=8000）的标签不成立。T2 的 900 是旧值，后续事实明确写 `timeout 900 → 300`；T3 的 `commitTokenThreshold` 属于 DSH 官方插件配置，不是 OpenViking 属性，且同一 topic 记录 8000 与 20000 仍无法区分。修复后复跑 T2 注入当前值 F059 并输出 300（success），T3 知识 need 弃权、不再注入 DSH 事实（仍 ambiguous）。修复后明确成功为 T1、T2、T5，合计 3/6；详见 §9 与 §9.1。原始证据文件保留不改，本报告以审计后标签和修复后复跑为准。

本报告只回答一个窄问题：**当 Agent 在真实执行中先调用工具、再回答一个项目知识问题时，Reflex 的 FactIndex 混合召回能否把正确事实按时送达并改变最终答案？**

- 模型：本地 Ollama `qwen3.5:4b-32k`（`num_ctx=32768`），真实生成，不是 mock LLM。
- 宿主：DSH 0.2.2-rc.3 headless，Node 26.13.0，隔离 profile + patch。
- 记忆后端：真实 OpenViking 0.5.3（127.0.0.1:1934）的只读 topic 快照；FactIndex 是从该快照构建的实验派生索引（BGE-M3 dense + BM25 + RRF，1,537 facts），不是生产 Fact API/Registry。
- 两臂提示词完全相同；都先调用 `working_directory`（省略 `cd` 参数，调用成功），再回答。A 臂不加载 Reflex，B 臂加载 Reflex active + FactIndex。
- 任务答案为单个数字，由真实配置事实唯一确定；任务在早前失败案例基础上选定，**不是独立盲测集**。

## 2. 结果

| 任务 | 问题 | 期望 | A（无记忆） | B（Reflex + FactIndex） | B 注入 |
|---|---|---|---|---|---|
| T1 | OpenViking Phase 4.2 查询用的 max_tokens 是多少？ | 6000 | 32768（错） | **6000（对）** | F007 `Ff9484cc511`，step 2，180 tokens |
| T2 | 配置回读 timeout 的值是多少？ | 900（旧值；当前 300） | 5000（错） | 900（旧值，非当前） | F012 `Fa25c513d9e`，step 2，183 tokens；**审计后 ambiguous/stale** |
| T3 | OpenViking 的 commitTokenThreshold 是多少？ | 8000（DSH 插件配置；8000/20000 未区分） | 1500（错） | 8000 | F008 `F8bdf5badf8`，step 2，175 tokens；**审计后 ambiguous/entity misattributed** |

原始标签合计 A 0/3、B 3/3；标签审计后为 A 0/3、B 明确成功 1/3（T1），T2/T3 降为 ambiguous。三次注入都发生在 **step 1 弃权（no_candidates）→ 工具成功（isError=false）→ step 2 注入**；即知识是在执行期、由工具结果创造的第二模型步骤中到达的，不是首轮用户消息前预置。

三个 B 会话：

- T1 `session-6d429ef1-985b-44f9-aef1-41bb17c9f6ef`，事实来源 `viking://user/admin/memories/topics/openviking/topic-recall-capacity.md`
- T2 `session-c554debc-2fd9-4609-a426-ff686f644b66`，事实来源 `viking://user/admin/memories/topics/openviking/context-notes.md`
- T3 `session-85126416-9539-4cae-ac6e-ff468cf885ed`，事实来源 `viking://user/admin/memories/topics/openviking/dsh-plugin-config.md`

## 3. 机制轨迹（T3，完整）

1. step 1：user 问题准入 knowledge/parameter need，focus=`commitTokenThreshold`；FactIndex 异步尚未返回，pre-step 弃权 `no_candidates`。
2. 模型调用 `working_directory`（无参数），工具成功返回 `D:\OpenVikingData\dsh-memory-reflex`。
3. step 2：异步召回已就绪；pre-step 选择 `F8bdf5badf8`（native F008，53 fact tokens / 175 framed tokens），写入 `user/message` seq=20；模型在第二次请求看到注入块，输出 8000。
4. step 3：need 已 satisfied，不再重复注入。

T1/T2 的轨迹相同；B 的 `fact_index_query` 分别在 148–231 ms 内返回 64 条候选。

## 4. 证据

- 结构化证据：`docs/evidence/TASK-SUCCESS-OLLAMA-20261201.json`
  - SHA256 `7867a59d3561de9cec09d4b3d07cd63964e20e3619ba188c0a281f19de8e92a0`，8,010 B。
- 三会话决策子集：`docs/evidence/TASK-SUCCESS-OLLAMA-20261201-decisions.jsonl`
  - SHA256 `283752c65778a62c6eea3b7adb96527d01d84d9800e8b8b35f5d68b2dcee553e`，11,668 B。
- 三会话注入账本：`docs/evidence/TASK-SUCCESS-OLLAMA-20261201-ledger.jsonl`
  - SHA256 `ae4b217839617d13bbb0ed7299127236ad84c671f40a63f1828a322dc179b53c`，3,169 B。
- 冻结快照：`eval/snapshot-live/`（1,537 facts；排除 2 个评测自生成 topic；`factsSha256=68818ce6…f22`）。
- FactIndex 构建产物不入库（21,682,673 B，SHA256 `b0d2523d8e1fb095ce54091e3e8cb2aba004d87de81f30090fae549d39fe90cf`）；构建命令见 §6。

## 5. 能证明什么、不能证明什么

能证明：

- 在本机真实模型 + 真实 OpenViking 快照 + 隔离 headless DSH 中，Reflex 可以在工具执行后的第二模型步骤注入正确事实，并改变最终数值答案。
- FactIndex 能找回 Topic Top-5 未带回的 `commitTokenThreshold` 事实：同一问题的 Topic-only B 运行（`session-9cbfb6e3-…`）focus 已正确但 25 个 topic 候选全部 entity=0，最终输出 5；接 FactIndex 后 step2 注入 F008，输出 8000。
- 注入块包含来源 URI、native fact id、revision、证据状态与“知识有效性未知”的条件化标注；不是整段 topic 注入。

不能证明：

- 不能把原始 3/3 或审计后的 1/3 当作 Task Success 率：n=3、单模型、单 prompt 模板、任务非盲测。
- T2 的 B 输出 900 是旧值，当前事实为 300；这暴露了“找到相关事实但选到旧版本”的风险，不能算成功。
- T3 的问题把 DSH 插件配置属性误写成 OpenViking 属性，且 8000/20000 未区分；不能算干净成功。
- 不能证明真实用户任务的收益、Steps 减少、Wrong-path 减少或成本收益。
- 不能证明生产 Fact API/Registry、生产 Active/Tier2、官方 0.5.42 Auto Recall 的行为。
- 注入事实的 lifecycle 仍为 `unknown`，因此按 conditional 注入；这不等于生产级事实有效性已验证。
- 不替代 100 条 human_review、14 天 Shadow、Coverage 人工复核或发布门禁。

## 6. 复现

1. 启动 OpenViking 1934 与 Ollama；创建 32k 模型：

   ```
   FROM qwen3.5:4b
   PARAMETER num_ctx 32768
   ```

2. 构建冻结快照与索引（不写生产 topics）：

   ```
   $env:EVAL_OUT_DIR='eval/snapshot-live'; node eval/build-live-dataset.mjs
   $env:EVAL_DATASET_DIR='eval/snapshot-live'; $env:EVAL_INDEX_PATH='_work/ollama-fact-index.json'; node eval/build-fact-index.mjs
   ```

3. 用 `_work/ollama-no-reflex.patch.yml`（A）和 `_work/ollama-reflex-factindex.patch.yml`（B）跑 headless；B 的 `retrieval.factIndex.statePath` 指向第 2 步产物。两臂提示词必须相同，并让 `working_directory` 省略 `cd`。

4. 审计目录 `D:/OpenVikingData/_work/reflex-ollama-task` 检查 `pre_step_decision`、`fact_index_query`、`injection-ledger.jsonl`。

## 7. 结论

这是 Reflex 的第一个**真实模型端到端 Task Success pilot**：T1 明确成功（A 32768 / B 6000），证明执行期工具步骤后按时注入可以改变最终答案；T2/T3 经标签审计不成立，扩展 T5 成功、T4 ambiguous、T6 grounding miss。修复后 T2 改为注入当前值并输出 300，T3 不再注入 DSH 事实；修复后明确成功 3/6（T1、T2、T5），不是 6/6，也不是原始 3/3。它把 E7 从 pending 推进到 “pilot / mechanism-level”，但不改变生产 Active 的 blocked 状态；下一步应把它扩展为 50 任务、独立盲测、多模型与人工判分，并单独报告 Task Success、Steps、Wrong-path、tokens 与 OTR。

## 8. 扩展运行（2026-12-01，3 个新任务）

原 3 个任务之后追加 3 个问题，使用相同 prompt 模板（“只调用一次 working_directory…”），B 臂使用 FactIndex。结果不是 3/3，必须按原样记录：

| 任务 | 问题 | 期望 | A 无 Reflex | B Reflex | 结论 |
|---|---|---|---|---|---|
| T4 | `retrieval.recall_intent_timeout_s` 默认多少秒 | 5.0 | 未跑 | 30 | **ambiguous**：注入 F054（268 tokens，seq 13），但同一事实同时写“默认 5.0”和“后来提到 30.0”；30 可解释为当前有效值，标签本身有歧义 |
| T5 | `pathlock_acquire_*` 的 `timeout_secs` 默认值 | 0.0 | 50 | 0.0 | **success**：注入 F052（234 tokens，seq 13），模型引用注入事实 |
| T6 | OpenViking 健康检查端口 | 1933 | 8081 | 80 | **failure（grounding miss）**：FactIndex 返回 64 候选，但问题属性“健康检查端口”没有字面出现在只给 URL 的事实里，gate 以 `gap_not_covered` 弃权；这是语义覆盖缺口，不是模型单独失败 |

扩展运行暴露并修复了 4 个真实缺陷：

1. `cleanAttribute` 未剥离尾部“默认/当前/目前”，导致“默认是多少”把“默认”当成属性名。
2. `META` 正则把裸“提到”当作元评论，使“把 timeout 提到 30.0”这类真实变更事实被判 `comment` 而拒绝注入。
3. `attributeTokens` 对“X 的 Y 的 timeout_secs”只取整段，现改为取最后一个“的”后的属性段。
4. `FactIndex.load` 只重算 entities、不重算 `assertionType`，旧索引元数据会把已修复的事实继续判为 comment；现在加载时重新分类。

证据：`docs/evidence/TASK-SUCCESS-OLLAMA-20261201-extension.json`、`…-extension-decisions.jsonl`、`…-extension-ledger.jsonl`。会话：T4 `session-76c01f41-…`（topic-only，300）、`session-8e18b02a-…`（修复前，30）、`session-99c0176d-…`（修复后注入，30）；T5 `session-b83abbca-…`（注入，0.0）；T6 `session-ab4d32c0-…`（弃权，80）。

限制：新增 n=3，其中 1 个 ambiguous、1 个 failure，不能据此提高成功率；仍为单模型、单模板、非盲测、非人审。T6 说明事实级召回之后仍需要属性语义覆盖；不能用增加正则或调阈值掩盖。
## 9. 标签审计（2026-12-01）

对原始 T1–T3 的 expected 值逐条与快照中的后续事实、属性归属和 sourceOrder 对照，结果如下：

| 任务 | 原始标签 | 审计发现 | 审计后状态 |
|---|---|---|---|
| T1 | 6000 | F007（sourceOrder 6）明确写 Phase 4.2 探测 max_tokens=6000，未发现后续改写 | success |
| T2 | 900 | F012（sourceOrder 15）是较早的“配置回读”观察；F059（sourceOrder 67）明确写 timeout 900 → 300，重试 1 → 2，F046 也写 timeout/重试：300 / 2。当前值是 300，900 是旧值 | ambiguous（stale label）；按当前值判 B 错 |
| T3 | 8000 | F008 属于 dsh-plugin-config.md，是 DSH 官方插件配置，不是 OpenViking 属性；F027/F034 明确说 commitTokenThreshold 8000 与 20000 仍无法区分 | ambiguous（entity misattributed + value unresolved） |
| T4 | 5.0 | F054 同一事实同时写默认 5.0 与后来 30.0 | ambiguous（原报告已注明） |
| T5 | 0.0 | F052 明确 timeout_secs=0.0 | success |
| T6 | 1933 | F044 只给 URL http://127.0.0.1:1933/health，问题属性“端口”无字面覆盖；另有事实说实际服务在 1934 | failure（grounding/属性语义缺口） |

**审计后（修复前）汇总**：A 0/6；B 明确成功 2/6（T1、T5）、ambiguous 3/6（T2、T3、T4）、failure 1/6（T6）。原始证据 JSON 不改写，审计记录见 docs/evidence/TASK-SUCCESS-LABEL-AUDIT-20261201.json。

**结论**：T2 说明“找到相关事实”不等于“找到当前有效值”，选择层需要优先较新 sourceOrder/明确 lifecycle；T3 说明问题本身可能把属性归属写错，评测标签必须先校验 owner，不能把 DSH 插件配置当成 OpenViking 配置。两者都不能用来支持 Task Success 3/3。

## 9.1 修复后复跑（2026-12-01）

针对 T2/T3 暴露的机制缺陷做了 5 处修复（D-119）：

1. `core/need/detector.mjs`：焦点优先可识别的属性名，而不是“配置回读”这类上下文标签；同时把“只回答/只调用一次/不要重复调用”等输出或执行格式指令排除出领域约束，避免生成错误的 R2 constraint need。
2. `core/facts/parser.mjs`：数值赋值与显式改值（`timeout 900 → 300`）也推断为 parameter，不再依赖“参数/配置/值”字面词。
3. `core/retrieval/fact-index.mjs`：加载持久索引时重新计算 `answersGap`，让解析修复不必重建全部向量。
4. `core/select/necessity.mjs`：实体匹配同时接受 `structure.focus`，请求属性本身可以满足实体门。
5. `core/facts/semantics.mjs`：`dsh-*.md` 且句子未显式声明 owner 的事实在语义投影中归 DSH；OpenViking 问题的 owner 校验会拒绝它。

复跑结果（同一本地 Ollama 模型、真实 OpenViking 只读快照、实验 FactIndex）：

| 任务 | 修复前 | 修复后 | 判定 |
|---|---|---|---|
| T1 Phase 4.2 max_tokens | B 6000 | B 6000，注入 F007 `Ff9484cc511` | success |
| T2 配置回读 timeout | 注入旧事实 F012，输出 900 | 注入 F059 `F66425e094a`（35 tokens），输出 300 | success（当前值） |
| T3 OpenViking commitTokenThreshold | 注入 DSH 事实 F008，输出 8000 | 知识 need 弃权 `gap_not_covered`，不注入 DSH 事实；模型输出 10 | 不再错误归属；但问题本身无效，仍是 ambiguous，不是正确答案 |
| T4 retrieval.recall_intent_timeout_s | 注入 F054，输出 30 | 注入 F054 `F5591b569e0`，输出 30 | ambiguous（同一事实含默认 5.0 与后来 30.0） |
| T5 pathlock timeout_secs | B 0.0 | B 0.0，注入 F052 `F229d0ca2b0` | success |
| T6 健康检查端口 | 弃权，输出 80 | 弃权，输出 8080 | failure（端口属性无字面覆盖，且 1933/1934 有争议） |

修复后明确成功：T1、T2、T5，合计 3/6；ambiguous 2/6（T3、T4）；failure 1/6（T6）。A 仍为 0/6。证据 `docs/evidence/TASK-SUCCESS-FIX-20261201.json`；会话：T1 `session-71ec4d35-…`、T2 `session-d6314556-…`、T3 `session-78fb048c-…`、T4 `session-0ca3a0ca-…`、T5 `session-6b6cc0b9-…`、T6 `session-bcebc039-…`。

**限制**：修复后每任务只复跑 1 次，是机制验证不是统计结论；T3 的“弃权”比“注入 DSH 事实”安全，但不能当作 OpenViking 的正确答案；T4 的同一事实同时含默认 5.0 与后来 30.0、T6 的端口属性语义仍未解决。
