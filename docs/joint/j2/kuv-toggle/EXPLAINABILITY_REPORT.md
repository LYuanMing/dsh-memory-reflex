# Runtime Reflex Need / Candidate 可解释性改造

日期：2026-12-09  
范围：m14050。只改运行时观测与 UI，不改 Recall、Selection、Injection 的选择逻辑。  
隔离环境：本地 DSH profile `reflex-toggle`，OpenViking `127.0.0.1:1971`，mock provider；未连接生产 1934/1939，未调用真实模型。

## 1. 先审计：运行时到底有什么

改造前逐项核对了 `core/runtime/app.mjs`、`core/runtime/injection-gate.mjs`、`core/model/*` 和 selection 产物：

已有、可直接复用：

- RuntimeInjectionGate：session 级 ON/OFF、attempt、四个阶段（retrieval_triggered / candidates_found / passed_filter / injected_into_request）、needIds、retrievedFactIds、passedFactIds、injectedFactIds、abstainReason、requestSeq、messageId。
- Need 状态：id、kind、layer、persistent、blocking、gapType、focus、requiredAttribute、entities、status、ruleId、decisionId、question。
- Candidate：Fact 的 id、statement、sourceUri、evidenceLevel、evidenceStatus、lifecycleStatus、conditions、exceptions、revision。
- Selection：decision（inject/abstain）、groups、rejected、abstained、score、decisionUtility、knowledgeGain；audit 里已有 fact_ranking 的 score。

改造前缺失、无法只靠 UI 补出的：

- 每个 Need 与候选的归属关系（旧 gate 只有 needIds 和扁平 factIds，selection 只有一个合并 groups）。
- 每个候选的通过/拒绝原因、relevance、被选中的明确标记。
- Need 的生成依据（触发它的 tool result / user message 片段）。
- 从 Need → Recall → Candidate → Filter → Selection → Serialization → Model Request 的逐阶段真实状态；尤其 Shadow 模拟不能伪装成真实注入。
- 原始 Need / Candidate / 筛选结果的可展开副本。

因此新增的是“记录 + 展示”，不是新的记忆决策。

## 2. 代码改动

- `core/runtime/explainability.mjs`（新）：`RuntimeExplainability`，按 session/attempt 保存 Need、Recall、Candidate、Selection、Serialization、Request、Shadow、Abstain；每步重置“本步是否通过/选中”，但保留同一 Need 之前的 recall/candidate 证据。上限：12 attempts、12 needs、8 candidates/need，statement 4000 字符，excerpt 500 字符。
- `core/runtime/app.mjs`：构造时创建 `runtimeExplain`；每个 pre-step `beginAttempt` 携带当前 `state.needs` 与 `state.shadowView.needs`；tool/user 触发 Need 时写 `recordNeed`；`recallFor` 与 async recall 完成时写 `recordRecall`；候选生成后写 `recordCandidates`；selection 后写 `recordSelection`；shadow 分支写 `recordShadow`；真实序列化前写 `recordSerialized`；request header 写 `recordRequest`；`runtimeStatus` 返回 `explain`。
- `core/runtime/injection-gate.mjs`：保持原有阶段事实，补充 attempt 的 needIds / factIds / 时间 / request 关联，供 explainability 读取。
- `core/config/schema.mjs`：`runtimeInjection.defaultEnabled` 默认改为 `false`（插件默认 OFF）；desktop profile 显式配置 `enabled: true, defaultEnabled: false`，备份 `C:/Users/LYM/.dsh/profiles/desktop/cordis.patch.yml.bak-default-off-20261209T0036`。
- `client/index.js`：每个 Need 独立卡片；七个阶段 chip；按 Need 分组的候选；Fact 正文、Topic、sourceUri、evidence、lifecycle、relevance、通过/拒绝原因、原始 JSON 展开；Shadow 警告；未记录字段显示 `unavailable`。面板宽度 600 CSS，避免被 composer 容器裁切；详情按钮由 `conversation.composer.dock` 注入。
- `core/runtime/replay.mjs`：测试 harness 显式打开 runtimeInjection，保持原有 replay 语义（不是产品默认值）。
- 新增 `test/unit/runtime-explainability.test.mjs`：完整链路、Shadow 永不序列化、缺失字段为 null。

明确没有改：`select` 的候选排序、validity/grounding 门、Recall 查询、注入文本格式、生产配置、生产 Active/Tier2/V4。

## 3. 真实 DSH Shadow 验证

运行：本地 profile `reflex-toggle`，`mode: shadow`，`defaultEnabled: false`，scope `viking://user/joint/memories/topics/j2/`，Fact fixture `FTOGGLE-001`。mock provider 在第三次请求阻塞；默认 OFF 时先跑两步，用户在请求 3 阻塞时点 ON，再释放，第三步完成 Recall → Candidate → Filter → Selection。

结果（`EXPLAIN_STATUS_FINAL4.json`，session `session-930507a0-14c7-4a75-ae02-ab4097a28b2d`）：

- gate stage 3 `passed_filter`，`enabled: true`，`effective: shadow_only`，`injectedFactIds: []`，`abstainReason: shadow_only`。
- Need `need-a11f2c9c-72e6-4ec0-b6c6-6e1c0245f901`：`recovery`，gapType `failure_cause`，focus/entity `COM15`，status `open`。
- 生成依据：`tool-result`，tool `pwsh`，isError `true`，failureClass `domain`，step 3，原始 stderr 片段 `Exception: COM15 burn failed: access denied (E7)`。
- 链：needGenerated=true，recallTriggered=true，candidatesFound=true，passedFilter=true，selected=true，serialized=false，inRequest=false。UI 中 Need/Recall/Candidate/Filter 绿色，Selection 灰色 `Shadow 模拟`，Serialization/Model Request 灰色 `未执行`。
- 候选：`FTOGGLE-001`，relevance `0.936175`，passed/selected true；Topic `j2/toggle-fixture.md`；sourceUri `viking://user/joint/memories/topics/j2/toggle-fixture.md`；evidence `test_fixture`；lifecycle `current`；正文与截图一致。
- 没有任何真实模型请求写入；这是 Shadow 证明，不是 Stage 4 真实注入证明。真实注入的 G 证据仍使用前一轮 `REQUEST_3_FULL_BODY.json`（ON/active）而不是本次。

截图：

- `docs/joint/j2/kuv-toggle/evidence/EXPLAIN_SHADOW_PANEL_FINAL.png`：Need 卡、七阶段、筛选/选中、候选组。
- `docs/joint/j2/kuv-toggle/evidence/EXPLAIN_SHADOW_CANDIDATE_FINAL.png`：候选正文、Topic、来源、evidence、lifecycle、relevance 0.936、已通过/已选中、原始 JSON 折叠项。

## 4. 测试

`npm test`：779 tests，760 pass，0 fail，19 skipped。包含 unit explainability 3 项、integration OFF→ON、contract replay。  
测试只覆盖记录/展示和既有选择路径；没有用前端伪造数据，也没有为了截图改变选择。

## 5. 已知限制

- Need 的“自然语言描述”来自运行时已有的 `question` 和错误片段；本改造没有新增 LLM 生成解释，因此它不是人写的根因，只是对真实缺口的可读化。
- `relevance` 只在 FactIndex/ranking 路径存在；其他来源没有分数时显示 `unavailable`，不补 0。
- `topic` 是文档标题/路径，不是单独 Topic API 的展示名；`sourceUri` 保留精确来源。
- Shadow 永远不能显示成真实注入；这是刻意保持的语义。
- 本次验证使用 mock provider，证明 DSH 运行时记录、状态接口、请求前路径和 UI 数据一致；不证明真实 LLM 会使用该记忆。
- Desktop profile 默认 OFF 已生效，但已打开的 Desktop 页面仍需要刷新/重启才能加载新 client bundle；这不影响服务端默认值。

## 6. 证据文件

- `evidence/EXPLAIN_STATUS_FINAL4.json`：status + explain 原始响应。
- `evidence/EXPLAIN_AUDIT_FINAL4.jsonl`：该 session 的 audit decisions（Need 承认、fact_ranking、shadow_decision、pre_step_decision）。
- `evidence/EXPLAINABILITY_RESULT.json`：本报告的机器可读摘要与文件 SHA256。
- 截图两个，见上。
