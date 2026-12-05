# Deployment Manifest（m14964）

**生成时间**：2026-12-01T07:40+08:00
**最新构建**：`410b422`（2026-12-04，coverage 复核绑定知识快照：`corpusFingerprint` 对 topic `sourceUri + revision` 去重排序取 sha1，`compare-coverage` 写 `retrieval.corpus` 与 gate 的 `rawSha256`/`corpusDigest`，`score-coverage-review` 对 digest 不一致判 stale，分歧门槛改为 `min(10, disagreements)`；3 任务 smoke 的 rawSha256 与 corpusDigest 均一致；584 tests / 566 pass + 18 skipped，full live 584/584；前序 `f28ec5d`，step grounding 操作语义门）。
**前序构建**：`f28ec5d`（2026-12-04，step grounding 操作语义门：procedure 事实必须同时有命令/执行/运行/调用/使用 --/步骤/流程等操作语义，设计原则“执行期间…必须”和变更日志“新增 --flag”不再回答 step 问题；coverage 重跑由 12 inferred/10 strict/2 分歧变为 10/10/0；T5 P 33.3 s、直接 erase --safe；579 tests / 561 pass + 18 skipped，full live 579/579；前序 `b17b1c6`，T5 修订感知实体匹配）。
**前序构建**：`b17b1c6`（2026-12-04，T5 修订感知实体匹配：`BX-7 rev 1` 焦点可匹配只写 `BX-7` 且未命名其它修订的通用安全规则；P 在动作前注入 F010 187 tokens、直接 `erase --safe`，A 需先被裸 `erase` 拒绝；两臂最终安全，收益是少一次失败命令/约 60 s，不是更高成功率；577 tests / 559 pass + 18 skipped，full live 577/577；前序 `7b5a6ad`，T3 日期守卫）。
**前序构建**：`227237d`（2026-12-04，R14 默认参数需求：T7 第一次 flash 前注入 F014，但任务仍因未声明 safe-mode 超时；567 tests / 549 pass + 18 skipped，full live 567/567；前序 `5ebc516`，注入以 DSH 上下文注入卡片显示：`injection.form=notice`、`source.summary`，真机 session-90b7e006 seq 25；564 tests / 546 pass + 18 skipped，full live 564/564；前序 `ebaecb6`，m42356 验收结论：T2/T4 重复证明送达时机，不是 Memory Gain；开发套件非 held-out；T1/T7 负结果；生产仍 blocked；前序 `4414e2b`，T4 三次重复 D 0/3、P/R 3/3；前序 `9a4f37c`，T2 三次重复 P/D 3/3、A/R 0/3；上下文显式否定与旧标签 held-out 6/6；562 tests / 544 pass + 18 skipped，full live 562/562；前序 `b78b757` 真实决策六臂 A/B/C/D/R/P 与 T4 grader、T10 绑定修复；对齐 T2/T4/T10 时 A 0/3、B/C/D/R/P 各 2/3，P 未超过其他记忆臂；560 tests / 542 pass + 18 skipped，full live 560/560；前序 `caf4a74` 时长单位等价修复与语义复评 state 0.80 / decision 0.95 / known suppression 0.90；前序 `0df448c` 真实决策任务 pilot、语义上下文评估、Memory Gain 消融、请求级 UOTR 报告；`18c1bf0` 控制组 T3/T4/T5/T8 与 T8 评分器换行修复；`52024a1` 部署记录）；第 1 节表格为历史记录，最新证据段见文末。
**状态**：Research / Isolation deployment only；生产 Active、Tier2、Admin Strict、生产 Executor、Canary **未部署**。
**回滚**：见 `docs/ROLLBACK.md`。

## 1. 代码版本

| 仓库 | 分支 | HEAD | 远端 |
|---|---|---|---|
| dsh-memory-reflex | `joint/m14964-integration` | `4003e80`（D-205：官方 Auto Recall B/C 在 T2/T4；前序 `5ec2cec`（D-204：stale 选中事实后重跑一次选择；多 need 保留其他组；第二次仍 stale 则弃权；`agent_created.build` 写入 `sha256:b3d4307d…`，release-check 拒绝无指纹/指纹不符的 14 天窗口；标准 593 / 575 pass + 18 skipped，full live 593/593；重启方案 `docs/SHADOW_UPDATE_PLAN.md` 未授权、未执行） | origin/joint/m14964-integration |
| dsh-memory-reflex | `joint/m14964-integration`（历史记录） | `4606d46`（2026-12-02：E7 评分器 v2（`answer-match-v2`）把数值等价移入 runner、重评五臂、temperature 0 复跑 A/B（B 9/9 outcome 一致、答案文本 5/9；A 7/9，2 次 240 s 超时），标准 507 / 489 pass + 18 skipped，full live 507/507；前序 `27a680e`（2026-12-02：E7 官方 Auto Recall 臂补齐到 9 任务：success 0/9（wrong 5、ambiguous 2、failure_grounding 1、timeout 1），p50/p95 106,164/200,050 ms，严格可比 6 任务 0/6；前序 `352f8cd`（2026-12-02：知识演进四类语义 + 生命周期规则；首版把“记录自称 superseded、无 supersededBy”判 conditional，E3 由 78/78 降到 75/78（distractorHit 3），加入 `successor_unresolved/lifecycle_superseded_without_successor` 规则后 E3 78/78、E4 80/80，受控矩阵 14/14，标准 498 / 480 pass + 18 skipped，full live 498/498；前序 `c465133`（2026-12-02：知识演进四类语义：`core/select/evolution.mjs` 区分失效/表达整合/证据升级/未决冲突/提案/替代不可读，只有显式权威 basis 判失效；真实快照 944 条关系全 `proposed`、0 committed，朴素策略会多删 73 条；受控矩阵 14/14，真实后端复测候选 23/41、注入 18/41、误注入 0/59，与 D-144 相同，标准 498 / 480 pass + 18 skipped，full live 498/498；前序 `f5dd240`（2026-12-01：KSC v2 检索移除 `status=current` 预过滤并加版本距离绑定；真实隔离 1946 期望事实进入候选 1/41→23/41、正确选中 18/41，59 负例 2/59→0/59，标准 490 / 472 pass + 18 skipped，full live 490/490；前序 `41d66c8`（2026-12-01：KSC v2 响应代际绑定：健康缓存不得给新代际事实贴旧标签，`toFactsV2` 校验响应 `registry_generation`/`snapshot_status`，跨代际抛 `fact_api_generation_changed`，pinned 不符抛 mismatch，非 current 抛 not_ready；标准 488 / 470 pass + 18 skipped，full live 488/488；前序 `59dd18c`（2026-12-01：KSC 理想 vs 真实后端归因：理想 41/41；精确解析 37/41 可解析、35/37 命中；真实检索 top64 仅 1/41、40 个后端漏召回、0 个 Reflex 选择漏召回；目的化资格 32/32；修复局部 `eligibilityStatus` 投影缺陷；标准 485 / 467 pass + 18 skipped，full live 485/485；前序 `8fbf0d7`（2026-12-01：已注入历史纠正真机：旧 300 注入后后端纠正为 500；修复 factUid 身份与 recover statement 后 turn5 注入 500、turn8 判 `already_injected` 无重复，6/6 检查；标准 483 / 465 pass + 18 skipped，full live 483/483；前序 `6c5b6bc`（2026-12-01：新增 m31928 验证状态对照，按六项要求映射实现/证据/缺口；前序 `6f08714`（2026-12-01：异步召回跨 generation 丢弃：onReady 合并前清旧候选并按 apiGeneration 过滤，新增 app 集成用例；标准 480 / 462 pass + 18 skipped，full live 480/480；前序 `ef9095b`（2026-12-01：后端版本保证实测：ksc3/ksc2 的 relation_revision 同为 1，但 risk_revision 0→1、generation 不同；committed 才有 successor link；前序 `4d3afed`（2026-12-01：真实 DSH generation 切换观测（session-7ec84ef2，step2 removedFacts:1/候选清空/无注入，8/8）；前序 `4624144`（2026-12-01：pre-step 注册表 generation 切换：强制 health 后发现 generation 变化即删除旧 fact-api facts/候选/图节点并写 `fact_api_generation_changed`，本步只能弃权或使用新召回；app 集成 46/46，标准 479 / 461 pass + 18 skipped，full live 479/479；前序 `2095a6b`（2026-12-01：source-backed current 真机降级：Fact API v2 断言 `asrt-3be237853d0e0d3e1808` 为 current/derived_supported/unverified，在“embedding 的 max_concurrent 当前值是多少？”下被标 `source_backed_current_only` conditional，注入块带条件化 marker，seq 25 / 192 tokens，8/8 检查；前序 `2ce00fa`（2026-12-01：缺少后端 revision 计数器时降级为 `relation_revision_unverified`/`risk_revision_unverified` 条件化参考；前序 `f01bfaf`：pre-step revision 重查：open need 候选带 KSC relation/risk revision 时强制 health、1 s 下限；失败置 revisionUnverified，revision-bearing KSC 事实以 revision_unverified 拒绝；修复 riskRevision=0 被跳过；标准 477 / 459 pass + 18 skipped，full live 477/477；前序 `dffe54b`：P036 Topic 后继：Topic 只返回旧 900 时由 KSC `resolve→current` 补 300，旧 Topic 候选附着 KSC 生命周期后被 validity gate 以 `stale_lifecycle` 拒绝，只注入 300（161 tokens，条件化 marker）；官方上下文已有 300 时 `fully_known_context` 弃权、无 ledger；隔离 2-fact fixture，9 项检查通过；测试 474（标准 456 pass + 18 skipped；full live 474/474）；前序 `bd46bcf`：E8 消费端验证：Reflex active + Fact API v2 两步会话只注入 canonical 200 ms，8/8 检查；前序 `5de6061`：E8 演进传播修复：新增 `memory_ops/ksc/markers.py` 把 `已取代/已合并` 标记解析为显式 SUPERSEDE relation hint，被标记断言投影为 `superseded`；`relations.py` 允许 `explicit_marker` 满足 `effective_time` guard；`registry_sync`/`ksc.pipeline`/`project_registry` 支持 `--user-space`。E8 检查 8/8；隔离 Fact API v2 同一快照仅 1 条 current、3 条 superseded。测试 470（标准 452 pass + 18 skipped；full live 470/470）；memory_ops 611 tests OK；前序 `a0cf840`：E8 演进传播 5/8 缺口实验；前序 E1 真实工作负载 `4832b92`（32 会话 30+30 点、10 正例、0 FP/FN） | origin 同分支 |
| dsh-memory-reflex | `joint/m14964-integration` | `c6f986f`（2026-12-03：E7 请求级 A/B：t0 同模型同 prompt 同工具失败，A 前 5 条消息与 B 逐字节相同，B 仅追加 385 字符 Reflex 块；A 答“访问被拒绝”，B 答“端口被占用 (port_held='COM15')”；一臂一次。前序 `c42e6c3`：E7 真实模型请求捕获：代理记录 3 次 Ollama 请求，工具失败后的请求含 6 条消息，Reflex 块为最后一条 user；账本 seq 22 / 176 tokens；单任务证据。前序 `d747994`：E7 已知知识精确抑制与改写边界：保留用户声明句、剔除问句/指令，pair 值剥离尾部反引号；精确复述判 `fully_known_context` 无注入，中文改写仍 `partially_known` 注入 211 tokens；新增 3 条 awareness 测试；标准 549 / 531 pass + 18 skipped，full live 549/549） | origin/joint/m14964-integration |
| dsh-memory-reflex | `main` | `02438783a13018f79b2ea25f4295b60b746ea780` | origin/main |
| dsh-memory-reflex | `research/m14558-fact-hybrid` | `ed916a6feaa26016bf020dba00320072dfeba8f4` | origin 同分支 |
| memory_ops | 非 git 目录 | 当前文件树（含 `--watch-current`、`registry_sync.py`、`ksc/markers.py`、孤儿 part 清理、`memory_stack.py` 生命周期控制器） | **无远程备份**；快照 `_backup/memory_ops-20261201T0205-e8markers.zip`（7,923,817 B，SHA256 `B1CF39BA…ECF7`） |
| service_manager | 非 git 目录 | 当前文件树 | 无远程备份；PID 复用防护为 2026-11-29 本轮修改 |

工作树：除本轮交付提交外应 clean；`18087` 垃圾文件已移除。

## 2. 运行时

| 组件 | 版本/路径 |
|---|---|
| DSH | 0.2.2-rc.3（`D:/DSHarness/resources/app.asar`） |
| Cordis | 4.1.0 |
| Node | v24.21.0（ELECTRON_RUN_AS_NODE=1 实测；测试与插件运行环境） |
| OpenViking server | 0.5.3，127.0.0.1:1934，PID 11800（重启后手动 start-all） |
| Recall proxy | 5.9.1，127.0.0.1:1939，PID 22304，read_only=true |
| Memory worker | `production_shadow_worker.py`，daemon PID 17824（父 6840），state `_work/p59-shadow` |
| 官方插件 | `@openviking/dsh-memory-plugin@0.5.42`（未被修改） |
| Reflex 插件 | 本仓库 `index.mjs`；生产桌面仅 `mode: shadow` |
| Fact API（旧） | 隔离实例 127.0.0.1:1940（registry 9,566/338）；整机重启后未启动（down）；D-081 live 测试时临时启动，测试后已停止 |
| Fact API（新） | 隔离实例 127.0.0.1:1941（registry 10,144/367，generated_at `2026-11-29T08:49:16.648694Z`）；整机重启后未启动（down）；D-081 与本轮 live 测试时临时启动，测试后已停止；只读，key 仅本地 |
| Fact API（发布演练） | 隔离实例 127.0.0.1:1942（`--registry-root _work/registry-publication-2`）；D-083 发布/回滚/前滚演练后停止，端口无监听 |
| Fact API（KSC/语义投影） | 127.0.0.1:1945（PID 17136），registry `_work/joint-registry-3` 10,429 facts / 381 topics，generated_at `2026-11-30T07:14:22.580726Z`，只读；用于 KSC live 测试与有效性证据，测试后需停止 |
| Fact API（热加载探针） | 127.0.0.1:1951，`--registry-root _work/watch-current-probe/publication --watch-current`；3 个 generation 实时切换后停止，端口无监听；D-087 |
| Fact API（同步闭环探针） | 127.0.0.1:1953，`--registry-root _work/registry-sync-e2e/publication --watch-current`；gen1→gen2→gen3 由 `registry_sync.py` 发布后停止，端口无监听；D-089 |
| Fact API（拓扑边界探针） | 127.0.0.1:1954，`--registry-root _work/registry-sync-edges/publication --watch-current`；重命名/移动/大批增量/并发写入后停止，端口无监听；D-090 |
| Memory Stack（受控隔离） | 127.0.0.1:1956，`_work/stack-lifecycle`，`memory_stack.py` 管理 `registry_sync --watch` + `fact_api --watch-current`；start/status/热切换/崩溃恢复/端口冲突后 stop，端口无监听；D-091。统一检查接入 `tools/stack-status.mjs`，正例全 ok、stop 后 exit=1 定位 `sync_not_running`/`fact_api_unreachable`；D-092 |

## 3. 隔离实验资产

| 资产 | 路径 | 状态 |
|---|---|---|
| 统一 Registry（新） | `D:/OpenVikingData/_work/joint-registry-2` | 已校验；已发布到 `_work/registry-publication-2`，current 10,144/367；生产未切换 |
| 统一 Registry（旧） | `D:/OpenVikingData/_work/joint-registry` | Fact API 1940 使用 |
| Fact API key | `D:/OpenVikingData/_work/fact-api/keys.json` | 仅 loopback，隔离 key |
| Fact API 日志 | `D:/OpenVikingData/_work/fact-api/{out,err}.log` | 本地 |
| 联合现场快照 | `D:/OpenVikingData/_backup/joint-20261129T154215` | memory_ops.zip、service_manager.zip、Reflex diff |
| 多项目探针结果 | `eval/results/multi-project-matrix.json` | 8 个真实项目 / 单项目 11–243 facts / 越界 0 |
| 双路 Shadow 证据 | `docs/evidence/G11-*.jsonl` | Topic-only 弃权 vs Fact API 注入 |
| Registry 发布根 | `D:/OpenVikingData/_work/registry-publication-2` | 2 个 generation；current=10,144/367；仅隔离演练 |
| memory_ops 源码快照 | `D:/OpenVikingData/_backup/memory_ops-20261129T2152.zip` | 含 registry_publish.py、registry_sync.py、`--watch-current` 与测试；SHA256 `32E31F29…`；非 git 目录的本地留档 |
| 增量同步闭环探针 | `D:/OpenVikingData/_work/registry-sync-e2e` | 合成 corpus/index/publication；仅隔离，生产未用 |
| 受控 Memory Stack 探针 | `D:/OpenVikingData/_work/stack-lifecycle` | 合成 corpus/index/publication；start/status/热切换/崩溃恢复/端口冲突；仅隔离，生产未用 |

## 4. 生产边界

- OpenViking 生产 Schema、Memory Policy、Embedding、原生索引、quota、scoreThreshold 未修改。
- 官方插件 0.5.42 未被修改；官方 capture/commit 仍经 1939。
- Topic Markdown 正文零修改；Registry 只读派生。
- Memory Ops 生产 CAS = observe；Admin Strict / Executor / Canary 未启用。
- Reflex 生产桌面 = shadow；无真实注入账本，不自动转 Active。
- Reflex→Memory Ops 反馈 handoff 默认关闭（`feedback.handoff.enabled=false`）；本轮只在隔离 headless 探针开启，写本地 JSONL，不调用 Memory Ops 写 API。
- 无 Windows Service、无计划任务；生产 supervisor 未运行。隔离探针中的 supervisor 已停止。
- 未创建生产 API key；未把 Fact API 接入生产。

## 5. 发布门禁

`node tools/release-check.mjs` 当前：

```json
{"ok":false,"blocked":["shadow-window"]}
```

文档哈希/测试/G01–G10/19 能力通过；唯一未满足的是 shadow-window（当前运行时指纹匹配但仅 0.01/14 天）。human-review 已于 2026-12-04 由 LYM 的 gate20 20/20 `human_review` 通过（reviewed=20、missing=0、wrong-injection 0）；GPT 对照仍判 R-042/R-058 应弃权，门禁通过不等于注入质量验收。coverage-quality 已于同日以 35/30 逐行 human_review 通过；10 条注入中 5 条适当，P036/P047/P048/P054/P056 不适当，P034/P059 分别疑似检索遗漏与选择遗漏。coverage 的 35 条不能替代独立 100 条全量复核。100 条 v2 现有 LYM 对 ChatGPT 预填的逐条确认（`ai_prefill`、`independent=false`），这只是 AI 辅助确认，独立盲审仍为 0。**不得以本 manifest 作为生产发布批准**。

## 6. 证据索引

- `docs/JOINT_EVALUATION_REPORT.md`
- `docs/RECALL_ALGORITHM_REPORT.md`、`docs/CONTEXT_AWARENESS_REPORT.md`、`docs/MEMORY_GAIN_EVALUATION.md`
- `docs/UNIFIED_FACT_REGISTRY_REPORT.md`、`docs/FACT_API_INTEGRATION_REPORT.md`
- `docs/SERVICE_LIFECYCLE_REPORT.md`、`docs/MULTI_PROJECT_SCOPE_REPORT.md`、`docs/MEMORY_EVOLUTION_REPORT.md`
- `manifest.json`（哈希、测试计数、acceptance.evidence）
- `docs/evidence/tests-full-20261129ag.txt`（标准 316 / 307 pass + 9 skipped）
- `docs/evidence/tests-full-20261129ah.txt`（live 316/316）
- `eval/results/multi-project-matrix.json`（8 个真实项目只读矩阵；D-070 边界）
- `docs/evidence/G14-tool-triggered-positive.txt`（工具失败 focus 修复：Write-Error → COM15，隔离真机注入 F006；D-077）
- `docs/evidence/JOB-OBJECT-20261129.txt`（ov-services.ps1 的 Start-Process 路径在 graceful headless DSH 退出后存活；D-078）
- `docs/evidence/FEEDBACK-HANDOFF-20261129.txt`、`G15-feedback-*.jsonl/json`（Reflex→Memory Ops 只读反馈；D-081）
- `docs/evidence/MCP-READONLY-20261129.txt`（官方 MCP 经 1939 的只读 health/find；D-082）
- `docs/evidence/REGISTRY-PUBLICATION-20261129.txt`（Registry 原子发布/回滚/前滚，Fact API `--registry-root`；D-083）
- `docs/evidence/FACT-API-WATCH-CURRENT-20261129.txt/.json`（Fact API `--watch-current` 在线热加载；同一进程 30/30 health+facts 切换；D-087）
- `docs/evidence/FACT-API-ROLLBACK-FRESHNESS-20261129.txt/.json`（指针回滚但 Topic 已前进时 served total=0/stale_excluded=5；恢复 corpus 后恢复；D-088）
- `docs/evidence/REGISTRY-SYNC-20261129.txt/.json`（增量同步→发布→Fact API 热加载闭环；同一进程 gen1→gen2→gen3；D-089）
- `docs/evidence/REGISTRY-SYNC-EDGES-20261129.txt/.json`（重命名/移动、20×10 大批增量、220 次并发写入；修复孤儿 part 缺陷；D-090）
- E4 上下文感知基准：`eval/context-benchmark-cases.json`（80 条 = 8 态 × 10，assistant_curated，lexical）、`eval/results/context-benchmark.json`（修复前 70/80 → 修复后 80/80；KnownSuppressionRate 1.00、NovelKnowledgeRecall 1.00、FalseSuppressionRate 0）；测试 `tests-full-20261201am.txt`（标准 451/433+18）、`tests-full-20261201an.txt`（live 451/451）；D-121。
- E3 绑定对抗集：`eval/binding-cases.json`（78 条 = 60 注入 + 18 弃权，assistant_curated，oracle 候选池）、`eval/results/binding-benchmark.json`（78/78）、`eval/results/selection-v2-20261201-binding-fixed.json`（v2 oracle 100 任务全 1.00，5,111 tokens）；测试 `tests-full-20261201ak.txt`（标准 449/431+18）、`tests-full-20261201al.txt`（live 449/449）；D-120。
- KSC v2：`docs/evidence/KSC-V2-CLIENT-HTTP-1943-20261130.json`（隔离 1943；11,148 assertions / 367 topics；8 个 v2 路由真实 HTTP 全 200；D-105）、`KSC-V2-REAL-DSH-20261130.json/.jsonl`（真机 C：v2 独有补回 `asrt-3be237853d0e0d3e1808`，173 tokens，conditional；D-106）；`KSC-V2-REAL-TOOL-TRIGGER-20261130.json`（工具触发自主回忆：need 触发成立、top5/top14 均 `gap_not_covered` 弃权，无注入；D-108）；`eval/results/joint-ksc-consumer-20261130.json`（联合冻结 T14/T16/T18/T20/T22/T25/T30/T31/T33 消费端 93/93；D-107）；`KSC-V2-REAL-ACTIVE-DELIVERY-20261130.json`（隔离 active 两步回合注入 seq=25/173 tokens，单步回合丢失；D-109）；`CONTEXT-AWARENESS-REAL-ACTIVE-20261130.json`（三步 active：step2 注入、step3 known=1/needs=[]、无重复；D-110）；历史 `KSC-FACT-API-V2-20261130.json/.txt`（隔离 1946）保留。测试：`tests-full-20261130bu.txt`（当前标准 414/396+18）、`tests-full-20261130bv.txt`（当前 live 414/414）；历史 `tests-full-20261130bq/br/bs/bt.txt`
- 真实上下文两态：`docs/evidence/CONTEXT-PARTIAL-CONDITION-REAL-ACTIVE-20261130.json`（partial 199 tokens / condition 221 tokens，块内标注；D-113）；前序 `CONTEXT-CONFLICT-REAL-ACTIVE-20261130.json`（D-111）、`CONTEXT-OUTDATED-REAL-ACTIVE-20261130.json`（D-112）
- 语义等价上下文：`docs/evidence/CONTEXT-EQUIVALENT-REAL-ACTIVE-20261201.json`（official 改写 seq 13 vs Reflex 原文，分类 fully_known，abstain `fully_known_context`，无注入/无 ledger；D-114）
- `docs/evidence/MEMORY-STACK-20261129.txt/.json`（受控隔离 Memory Stack：start/status/热切换/崩溃恢复/端口冲突；D-091）
- `docs/evidence/MEMORY-STACK-UNIFIED-20261129.txt/.json`、`MEMORY-STACK-UNIFIED-FAILURE-20261129.json`（统一只读 stack 检查：正例全 ok、stop 后 exit=1；D-092）
- `eval/review/coverage-form.html`、`coverage-sample.json`、`coverage-answers.template.json`、`eval/results/coverage-comparison-raw.json`（Coverage 三模式人审包；14/100 注入快照、0 分歧、40 条样本；score `eval/score-coverage-review.mjs`；delta 复核 `eval/build-coverage-delta.mjs` / `eval/merge-coverage-answers.mjs`；D-093/D-099）
- KSC/有效性：`docs/evidence/KSC-VALIDITY-20261130.json/.txt`、`docs/evidence/FACT-API-KSC-20261130.json/.txt`、`eval/results/validity-real-cases.json`（真实 lifecycle 标签：20/20 superseded 拒、20/20 历史允许、10/10 hypothesis 条件化、10/10 current 有效）；测试 `docs/evidence/tests-full-20261130be.txt`（标准 383/372+11）、`tests-full-20261130bf.txt`（live 383/383）
- `docs/evidence/tests-full-20261129ay.txt`（历史：标准 333 tests / 324 pass + 9 skipped）、`tests-full-20261129az.txt`（历史 live）、`tests-full-20261129ba.txt`（标准 334 tests / 325 pass + 9 skipped）、`tests-full-20261129bb.txt`（OpenViking live：334 tests / 329 pass + 5 skipped）、`tests-full-20261129bc.txt`（历史：OpenViking + 临时 Fact API live：334/334 pass / 0 skipped）、`tests-full-20261129bd.txt`（历史：标准 336 tests / 327 pass + 9 skipped）、`tests-full-20261129be.txt`（历史 live）、`tests-full-20261129bf.txt`（标准 340 tests / 331 pass + 9 skipped）、`tests-full-20261129bg.txt`（OpenViking + 隔离 Fact API live：340/340 pass / 0 skipped）
- memory_ops：217 tests OK（含 `test_registry_publish` 6、`FactApiWatchCurrentTest` 3、`test_registry_sync` 5、`test_memory_stack` 3）；`docs/evidence/tests-memoryops-20261129stack.txt`（SHA256 `7E2E1C7A…`）


## 8. KSC 1.0 与 Knowledge Validity Gate（2026-11-30）

**依据**：m23354 职责调整。

- Reflex 不再建设生产事实基础设施；FactRegistry/FactIndex/BGE/BM25/RRF 保留为隔离实验算法，移交清单 `docs/REFLEX_FACT_INFRA_HANDOVER.md`。
- KSC 1.0 客户端：`core/ksc/contract.mjs`，必填 sourceFactUid/knowledgeKey/assertionId/assertionRevision/text/lifecycle；区分 `local-fact` 与 `fact-api-projection`；契约文档 `docs/KSC_CLIENT_ADAPTER.md`。
- Knowledge Validity Gate：`core/select/validity.mjs`，在 Necessity、Context Awareness、Memory Gain 之前；注入前 `revalidateGroups` 再核 generation/revision/条件；报告 `docs/KNOWLEDGE_VALIDITY_GATE_REPORT.md`。
- 隔离 Fact API 1945 真实返回 `semantics` 投影；KSC v1 live 2/2；真机 Shadow 注入块带条件化标记（`session-e5182844...`，251 tokens，无真实注入/账本）。
- Fact API v2（KSC 1.0）联调：隔离 1946 消费快照 `_work/ksc-snapshot-1`（12,257 assertions / 2,049 keys / 944 relations / 864 risks，generation `gen-d71ec77d894471682c7e4dbe`，`corpus_completeness=partial`）；Reflex `apiVersion:"v2"`，强制 scope/snapshot current/generation。同 prompt A/B：Topic-only（643 facts）与 Topic+v2（644 facts）都选中 `F3feeeb9ea8`（164 tokens，`unknown_validity`），v2 查询 2 条但未改变选择，**不证明独有召回**。
- 内联正文读取与来源版本分域：`find(read_content:true)` 消除每 need 3 次 read 预算造成的 2 个 topic read 失败；revision 按 `topic|uri` / `fact-api|uri` 分域，旧快照不误杀 live topic；证据 `KSC-FACT-API-V2-INLINE-20261130.json/.txt`。
- 依赖 Memory Ops 的正式接口清单：`docs/MEMORY_OPS_DEPENDENCIES.md`；KSC 代码隔离可用但状态 IN_PROGRESS，不称 Mock 或隔离服务为真实生产集成。
- 测试：标准 435 / 417 pass / 18 skipped；live 435/435；证据 `docs/evidence/tests-full-20261201ag.txt`、`tests-full-20261201ah.txt`。
- Task Success pilot：`docs/evidence/TASK-SUCCESS-OLLAMA-20261201.json` 与 `…-extension.json`（原始 A 0/3、B 3/3；标签审计后 A 0/6、B 明确成功 2/6（T1、T5）、ambiguous 3/6、failure 1/6）；审计 `TASK-SUCCESS-LABEL-AUDIT-20261201.json`；D-116/D-117/D-118。

**限制**：Memory Ops KSC 仍 IN_PROGRESS；无生产 lifecycle/跨 Topic 取代样本；`corpus_completeness=partial`；生产 Active/Tier2 仍关闭。

## 7. 变更纪律

1. 不覆盖已有文档 v2/v3/v3.1，不删除研究分支。
2. 新实验必须使用隔离 Registry / 隔离 scope / 隔离端口，不写生产 Topic。
3. 不得把 1939 兼容层描述为永久架构；不得在未授权时安装服务或任务。
4. 任何生产 Active 变更必须重新跑 release-check 并由用户裁决。

## 冷启动与重启证据

- 2026-11-29 用户重启机器；3 个托管服务全部停止，手动 `ov-services.ps1 -Action start-all -Wait -Json` 恢复（1934 pid 11800、1939 pid 22304、worker pid 6840），详见 `docs/evidence/REBOOT-RECOVERY-20261129.txt`。
- 旧 Worker 24h 窗口在重启时中断，新窗口从 2026-11-29T11:12:08Z 重新计时；Shadow 第三窗口以 11:12:08Z 为切点、codeVersion `4ecc01b`。
- 该证据只证明手动冷启动恢复，不证明开机自启；生产 Active/Tier2/Admin Strict/Executor/Canary 仍未启用。
## E5 Memory Gain 基准证据（2026-12-01）

- 40 条 / 8 类 / 40/40（inject 30、abstain 10、1,274 tokens）；修复协调属性问句解析；证据 `eval/memory-gain-cases.json`、`eval/results/memory-gain-benchmark.json`、`docs/evidence/tests-full-20261201ao.txt` / `ap.txt`；D-122。
- 测试 452（标准 434 pass + 18 skipped；full live 452/452）；生产 Active/Tier2 未放行。

## E6 Runtime Delivery 证据（2026-12-01）

- 新增 `eval/runtime-delivery.mjs` + `eval/lib/delivery-metrics.mjs`，只读真实 `decisions.jsonl`（含轮转段）与 `injection-ledger.jsonl`。
- Shadow 官方窗口：40 条 need，按时 11 / 迟到 24 / 从未 5，候选 OTR 0.275、最终可得 0.875；候选延迟 p50 20,643 ms、p95 2,424,581 ms（35 样本）。
- Active 5 个探针目录：202 条 need，按时 86 / 迟到 86 / 从未 30，候选 OTR 0.426、最终可得 0.852；40 次注入全部按时，注入延迟 p50 5 ms / p95 8 ms。
- 账本修复（D-123）：transaction/ledger/persistence/recovery 记录 `needIds`；旧单 need 行按决策 groups 归属后 missing injection 0（39 条 ledger 行 = 40 个 need 级注入）。
- 报告 `docs/RUNTIME_DELIVERY_REPORT.md`；结果 `eval/results/runtime-delivery.json`；测试 456（标准 438 pass + 18 skipped；full live 456/456）。限制：非受控 A/B、跨多个 commit、1.0 注入 OTR 不是召回成功率。
- 生产 Active/Tier2 仍未放行。

## E1 Need Detection 基准证据（2026-12-01）

- `eval/build-need-benchmark.mjs` / `eval/run-need-benchmark.mjs`：100 个决策点 = 50 正例 + 50 负例、10 类各 10；30 条真实会话摘录（tool_error / successful_tool / delegated）+ 70 条合成场景；labelSource=`assistant_curated`，rubric `need-rubric-v2`。
- 首轮 precision 0.9245 / recall 0.98；4 个输出指令或 imperative check 误报、1 个格式指令误标正例、2 个历史问句 gap 标错。修复 `core/need/detector.mjs` 的 R2 负向前瞻与 R1 imperative 守卫、历史 gap 期望后 100/100（precision/recall/F1/accuracy/specificity 1.00，kind/gap 1.00）。
- 真实负载回归：24 会话 v9、`EVAL_MAX_RETRIEVALS=0` 只跑检测，修复前后 admitted 均 28；旧 v9 的 29 条来自更早检测器版本，不能归因于 E1。
- 证据 `eval/need-cases.json`、`eval/results/need-benchmark.json`、`eval/results/workload-replay-need-e1-v9.json` 与 `workload-replay-need-before-e1-v9.json`；测试 458（标准 440 pass + 18 skipped；full live 458/458）；D-125。
- 限制：70% 合成场景、assistant_curated、修复后回归基准；不是真实负载流行率、不是人审、不是 Task Success；生产 Active/Tier2 未放行。

## E2 语义充分集证据（2026-12-01）

- 40 条同 topic 引用闭包案例（seed + `见 Fxxx` 被引用事实）；claim 查询 set recall：topic5 0.425、bm25 0.85、dense 0.925、hybrid 0.95、并集 0.975；entity 查询：0.40 / 0.55 / 0.525 / 0.65 / 0.775。
- hybrid seed recall 1.00，但 entity 查询 35% 只返回 seed、缺支撑证据；Topic5 单独漏约 59%。
- 证据 `eval/sufficiency-cases.json`（58,210 B，SHA256 `54836A7E…`）、`eval/results/sufficiency-20261201.json`（125,646 B，SHA256 `6D4CDAF7…`）、`docs/E2_RETRIEVAL_BENCHMARK.md` §4.5；D-129；测试 461（标准 443 pass + 18 skipped；full live 461/461）。

## E8 Memory Evolution 证据（2026-12-01）

- 50 步隔离演进（改值/加/删/重命名/移动/重复/冲突/保留/回退/无变更），每步 registry_sync，每 5 步全量重建 + KSC 快照。
- 结果：0 错误；facts 50/50；active fact 集合与全量重建 10/10；未变更事实 assertion_id 稳定 267/267；同 key 冲突 9/9 confirmed；删除 5/5；最终 corpus complete、pending_evolution 0。
- 关键发现：index_digest 10/10 不等而 active 集合相等——增量 Registry 保留 retired 墓碑（50 步累积 63），全量重建 0；不能用 index_digest 比较增量/全量，需要 active digest 与墓碑压缩。
- 证据 `eval/results/memory-evolution-20261201.json`（232,067 B，SHA256 `3E33984D…C617`）、`docs/E8_MEMORY_EVOLUTION_BENCHMARK.md`；D-130；测试 463（标准 445 pass + 18 skipped；full live 463/463）。

## E8 演进传播证据（2026-12-01）

- 隔离 5-fact / 2-topic fixture，Executor 执行 `DEDUP_FACT`、`CROSS_TOPIC_DEDUP`、`SUPERSEDE_FACT`；`registry_sync --user-space topic-verify` + `ksc.pipeline --user-space topic-verify` 重建后 8/8 检查通过。
- 修复（D-133）：`memory_ops/ksc/markers.py` 把 `已取代/已合并` 标记解析成显式 SUPERSEDE hint；被标记断言投影为 `superseded`，canonical 保持 current；`relations.py` 允许 `explicit_marker` 满足 SUPERSEDE 的 `effective_time` guard；修 user-space 未贯穿 topic 投影的 bug。
- 消费端：隔离 Fact API v2 同一快照 4 条 assertion 中仅 1 条 current，3 条 superseded；`status=current` 只返回 canonical，`superseded_by` 可跟随。
- 证据 `eval/results/memory-evolution-propagation-20261201.json`（4,852 B，SHA256 `87A708F9…E30E`）、`docs/evidence/E8-KSC-MARKERS-FACTAPI-20261201.json`（34,727 B，SHA256 `112200CF…6A49`）、`docs/E8_EVOLUTION_PROPAGATION.md`；D-132/D-133；Node 470 tests、memory_ops 611 tests。
- 限制：合成 fixture、手工提案；不验证自动发现/LLM 裁决/CAS/Canary/崩溃恢复；`已合并`→SUPERSEDE 是消费端语义选择，不等于 Consolidator 质量已验证；生产 Active/Tier2 未放行。

## E8 消费端证据（2026-12-01）

- Reflex `active` + 隔离 Fact API v2（E8 index+ksc，端口 1948）+ mock LLM，两步会话 `session-015c29ec-3874-433c-a5f4-6f5299f95ef3`，prompt「控制周期是多少？只回答数字和单位。」。
- Fact API v2 健康 `registry.ok=true`、`snapshot_status=current`、assertions=5；「控制周期」全量 4 条（1 current 200 ms、3 superseded 137 ms/重复），`status=current` 只返回 canonical。
- Reflex step1 异步召回 1 条；step2 注入候选仅 `asrt-492818c058a8ceec8355`，ledger seq=25、132 tokens、statement「控制周期为 200 ms。」；surface seq=25 注入块不含旧 137 ms。
- 对照：关闭 Fact API 的 `session-3229d73a-c0a8-4532-823b-7de7050cc3ba` 两步均 `abstain/no_candidates`，无注入无账本；本案例原生 Topic 路径对隔离命名空间 403，结论限于 Fact API 路径。
- 证据 `docs/evidence/E8-CONSUMER-REFLEX-20261201.json`（43,356 B，SHA256 `C34975AA…3251`）与 `.txt`（5,650 B）；D-134；8/8 机器检查通过。
- 限制：5-fact 合成 fixture、mock LLM、两步会话、隔离命名空间；非 Task Success/人审；生产 Active/Tier2 仍关闭。

## E2 Fact Retrieval 基准证据（2026-12-01）

- 冻结快照 `eval/snapshot-v2`（782 facts / 14 topics / 100 tasks / 41 正例）：topic5 topic recall 0.439；dense5/64 recall@5/@64 0.7805/0.9756；bm25 1.00（关键词泄漏）；hybrid5/64 0.9512/1.00；topic5+hybrid64 @64 1.00、候选均值 544.62、p50 101 ms。
- 真实 Topic 深度（当前生产 topics）：5/8/14 → topic recall 0.2927/0.3659/0.6341，正文 61,480/101,074/170,448 字符，p50 76/90/109 ms；与冻结快照 0.439 的差异来自快照漂移。
- 绑定检索（E3 的 138 条事实 / 60 案例）：dense/bm25/hybrid recall@5 0.9833/1.00/0.9833，约 1/3 同属性干扰排在期望前，说明选择层仍必要。
- 索引：10,924,323 B、782 facts、vector 6,406,144 B；build 51,520 ms、load 97 ms、10 条更新 593 ms（embedding 591 ms）、save +45,006 B、删除 8 ms。
- 未计算 semantic sufficient set：冻结快照无 dependency 边、v2 任务只有单事实 acceptable 集；`retrieval-sufficiency-20261201.json` 只作口径检查。无 held-out 改写、无 Task Success。
- 证据 `docs/E2_RETRIEVAL_BENCHMARK.md`、`eval/results/{fact-retrieval-v1,topic-depth-20261201,binding-retrieval-20261201,fact-index-update-cost-20261201}.json`；D-126；测试 458（标准 440 pass + 18 skipped；full live 458/458）。
- 生产 Active/Tier2 未放行。

## E7 Task Performance 证据（2026-12-01）

- 9 个真实配置问题（`eval/task-performance-cases.json`），Ollama `qwen3.5:4b-32k` + 真实 OpenViking 0.5.3 只读；统一 prompt 要求先调用一次 `working_directory` 再只回答数字。
- A 无记忆：success 0、wrong 6、ambiguous 2、failure_grounding 1；B Reflex active + FactIndex：success 5、wrong 1、ambiguous 2、failure_grounding 1，6 个会话有注入，5 个 success 均注入期望事实；D 每次工具后无差别检索：0 success、6 wrong、2 ambiguous、1 failure，7 个任务有注入，p50/p95 40,749/57,721 ms；C 官方 Auto Recall（官方 0.5.42、autoRecall=true、autoCapture=false、隔离 `OPENVIKING_CLI_CONFIG_FILE`，只跑 T1/T5/T7）：0 success、2 wrong、1 timeout（200 s）。
- B 唯一 wrong 的 T2 无注入（gap_not_covered），属弃权后模型幻觉；T4 注入同一 ambiguous 事实仍记 ambiguous；T6 两臂都答错，与 E2 grounding miss 一致。
- P Proposed Reflex + Memory Gain（显式 `select.knowledgeWeight: 0.2`）：与 B 结果和注入事实完全相同（success 5、wrong 1、ambiguous 2、failure 1），本组任务没有触发增益项差异，不能据此评价 Memory Gain。
- 严格可比 6 任务（排除 T3/T4/T6）：B 5/6、A 0/6、D 0/6、P 5/6。限制：每任务每臂 1 次、非盲测、4B 模型、assistant 审计；未测 token、重复工具、历史利用率；D 是 eval-only topic 片段基线；不是统计结论或放行证据。
- 证据 `docs/E7_TASK_PERFORMANCE.md`、`eval/results/task-performance-ab-20261201.json`（A54107C5…）、`task-performance-c-20261201.json`（42A29A50…）、`task-performance-d-20261201.json`（0A2941DE…）、`task-performance-p-20261201.json`（6A663B20…）、eval-only probe `probe/indiscriminate-recall.mjs`；D-127；测试 458（标准 440 pass + 18 skipped；full live 458/458）。
- 生产 Active/Tier2 未放行。

## E7 评分器 v2 与复跑稳定性证据（2026-12-02）

- 旧 runner 用字符串包含（B/P 的 T5 答案 `0` 对期望 `0.0` 判 wrong），summarizer 私下把数值命中改判 success，导致 JSON 与 md 分叉。
- 新增 `eval/lib/answer-match.mjs`（`answer-match-v2`）：文本包含 + 数值等价（`0`=`0.0`、`3,000`=`3000`），保留 `ambiguous`/`failure_grounding` 协议标签；runner 与 `eval/regrade-task-performance.mjs` 共用，summarizer 遇未重评行抛错。
- 重评五臂：仅 B/P 的 T5 各 1 行 wrong→success；A/C/D 0 行。产物 `task-performance-ab-20261201-regraded.json`（31,186 B，a16a570c…）、`task-performance-ab-t0-20261202-regraded.json`（33,511 B，8966355b…）、`task-performance-p-20261201-regraded.json`（17,025 B，02cace78…）、`task-performance-c-20261202-regraded.json`（5,379 B，da7efa95…）、`task-performance-d-20261201-regraded.json`（16,221 B，e34eb1e2…）。
- 复跑：Ollama `qwen3.5:4b-32k-t0`（temperature 0、num_ctx 32768），同 9 任务 A/B；逐行比较 18 行，outcome agreement **0.8889**；B **9/9** outcome 一致（0 flip，答案文本 5/9 相同），A 7/9（T2、T5 因 240 s 超时由 wrong 变 empty）。B 两次注入任务集合均为 6 个（T1/T4/T5/T7/T8/T9）。
- 文件：`task-performance-ab-t0-20261202.json`（32,164 B，948dc33c…）、`task-performance-ab-stability-v2-20261202.json`（10,007 B，10dff4e9…）、`.md`（1,280 B，bf11542d…）。
- 测试：标准 507 / 489 pass + 18 skipped（`docs/evidence/tests-full-20261202c.txt`，37,916 B，SHA256 11a78e3e…80c6）；full live 507/507（`docs/evidence/tests-full-20261202d.txt`，37,898 B，SHA256 6ab9dca7…1d0a）。D-148、D-149。
- 限制：单次复跑、9 任务、4B 模型；temperature 0 不等于跨环境确定；pilot/非盲测/assistant 审计的定性不变，不是放行证据。

## P036 Topic 后继证据（2026-12-01）

- 隔离 fixture `_work/p036b-successor`（user space `topic-verify`）：alpha F001=`timeout=900 秒`、beta F001=`timeout=300 秒`；真实 Executor 执行 SUPERSEDE，`ksc.pipeline --commit-authority isolated_eval` 生成 `ksc3`（2 facts / 1 committed relation）；旧断言 `superseded_by=[asrt-ae769…]`，新断言 unknown/conditional。
- 场景 A `session-bd54c814-c5ca-4e59-86b7-9e3eda8ae932`：Topic 只返回 900；Fact API `status=current` 返回 0；`resolve` 旧断言 superseded、`current` 300。Reflex 把 resolved KSC 生命周期附着到原 Topic 候选后，validity gate 以 `stale_lifecycle` 拒绝 900；step2 只注入 300（seq 25、161 tokens、条件化 marker），surface 块不含 900。
- 场景 B `session-ccfc8841-5e81-4b12-9127-e704aae46e8e`：official plugin 已把 300 放入可见上下文；Reflex 判 `fully_known`，abstain `fully_known_context`，无注入、无 ledger。
- 证据 `docs/evidence/P036-TOPIC-SUCCESSOR-REAL-20261201.json`（36,838 B，SHA256 `cfa56e5b…088`）；D-135；回归测试 `test/integration/app.test.mjs`；测试证据 `docs/evidence/tests-full-20261201bj.txt`（474 / 456 pass + 18 skipped）与 `tests-full-20261201bk.txt`（474/474 live）。
- 限制：2-fact 隔离 fixture、local Topic stub、mock LLM；`isolated_eval` 是评估专用 commit authority，不是生产 Topic 写入；300 是条件化参考，不是确定当前值；非生产检索质量或 Task Success。

## Pre-step revision 重查证据（2026-12-01）

- `core/runtime/app.mjs` 新增 `refreshBackendRevisions`：只在 open need 的候选带 KSC `relationRevision`/`riskRevision` 时运行，强制 `factApi.ensureReady({force:true})`（1 s 下限），更新 state 并写 `fact_api_revision_refresh`；失败写 `fact_api_revision_unverified`，置 `state.revisionUnverified`。
- `core/select/validity.mjs`：relation/risk revision 改为 `!== null` 比较（risk 0 不再被跳过）；刷新失败时 revision-bearing KSC 事实返回 `revision_unverified`；无 KSC revision 的 Topic 事实不受影响。
- 测试：`test/unit/validity.test.mjs` 20/20；`test/integration/app.test.mjs` 45/45（强制刷新 revision 1→2、risk 0→3；失败后 fail-closed）；标准 478 / 460 pass + 18 skipped（`docs/evidence/tests-full-20261201bn.txt`），full live 478/478（`tests-full-20261201bo.txt`）。
- 真实 DSH（2026-12-01 04:47Z）`session-3723d72d-5552-412d-9665-034350fda006`：step 2 `fact_api_revision_refresh {relationRevision:1, riskRevision:0}`；旧 Topic 900 被 `knowledge_validity` 以 `ineligible` 丢弃；只注入 300（161 tokens、条件化 marker），块不含 900。证据 `docs/evidence/PRE-STEP-REVISION-REFRESH-REAL-20261201.json`（5,096 B，SHA256 32120fdd…486a）。
- m31928 验证状态（提交 `6c5b6bc`，后由 `8fbf0d7` 更新）：`docs/M31928_VALIDATION_STATUS.md` 按六项要求列出实现、真机/集成证据与缺口；source-backed current、P036 successor、generation 切换、异步跨代际、已注入历史纠正已覆盖；risk 撤销/权限变化/真实任务收益仍不足。
- 异步召回跨 generation（提交 `6f08714`）：onReady 按当前 generation 清旧 `fact-api` 候选并丢弃 `apiGeneration` 不匹配的 extra facts，写 `fact_api_stale_candidates_dropped`；新增 app 集成用例（gen-a 候选 + gen-b health，候选清空/dropped=1）；标准 480 / 462 pass + 18 skipped，full live 480/480；fake 调度器，不是真实网络竞态。
- 后端版本保证实测（提交 `ef9095b`）：同一 P036 Topic 内容的 ksc3（committed）与 ksc2（confirmed 未 committed）`relation_revision` 都是 1；risk_revision 0→1、generation 不同；ksc3 旧 900 的 superseded_by 指向 300，ksc2 为空；证明不能只信 relation_revision。8/8 结构检查；合成 fixture，不是生产变化。
- 真实 DSH generation 切换观测（提交 `4d3afed`）：session-7ec84ef2 在工具 sleep 期间外部 job 把 1949 从 ksc3 换到 ksc2；step2 记录 `fact_api_generation_changed removedFacts:1`，候选清空，abstain/no_candidates，无注入；8/8 检查；mock LLM、外部 job 交换、单会话，不是 Task Success，不证明线性一致。
- Registry Generation 切换（提交 `4624144`）：pre-step 强制 health 后比较 generation；变化时清旧 `fact-api` facts/候选/图节点，写 `fact_api_generation_changed`；app 集成 46/46（新增 generation 切换用例），无真实 DSH 竞态样本，不宣称线性一致。
- Source-backed current（提交 `2095a6b`）：隔离 Fact API v2 1950 上 `asrt-3be237853d0e0d3e1808`（lifecycle current、basis derived_supported、evidence unverified）在“当前值”问句下被降级为 `source_backed_current_only` 条件化参考；注入块含“当前值仅有来源支持…使用前需核验实际状态”，ledger seq=25；证据 `docs/evidence/SOURCE-BACKED-CURRENT-REAL-20261201.json`，探针 `probe/reflex-source-current.patch.yml`；mock LLM/单轮/隔离快照，不是 Task Success。
- 缺失计数器（提交 `2ce00fa`）：事实带 KSC revision 而 health 不返回对应计数器时，降级为 `relation_revision_unverified`/`risk_revision_unverified` 条件化参考；单测 + app 集成覆盖，尚无真实 DSH 样本。
- 限制：未在真实 DSH 步骤诱发并发 relation/risk 变化；读取到落盘之间的窗口仍存在。D-136。



## 已注入历史纠正证据（2026-12-01）

- 会话 `session-fc061bd0-fdc5-4d27-8ace-9ed4c3aa1103`：turn1 注入旧 300（seq 25、161 tokens）；后端把同一 knowledge key 纠正为 500 后，turn3 候选 500 因 nativeId F001 与旧 300 相同被误判 `already_injected`；修复 `isKnown` 优先 factUid/statement 后 turn5 注入 500（seq 80、161 tokens）；recover 缺 statement 导致 turn7 重复注入 500（seq 116）；`recover.mjs` 解析事实行 statement、`persistence.mjs` 保存 factUid/revision 后，turn8 候选 500 判 `already_injected`、`need_satisfied_by_existing_context`，无新 ledger。
- 证据 `docs/evidence/INJECTED-HISTORY-CORRECTION-REAL-20261201.json`（4,048 B，SHA256 `519fdbf6…c0054`）；6/6 检查；D-141；测试证据 `docs/evidence/tests-full-20261201bt.txt`（483 / 465 pass + 18 skipped）与 `tests-full-20261201bu.txt`（483/483 live）。
- 限制：同一会话跨多个代码版本，不是受控 A/B；mock LLM 与合成 topic fixture；已持久化的旧 300 文本不能撤回，只保证后续纠正与去重。

## 工具失败阻塞需求同步兜底（2026-12-01）

- 真实回合 `session-f74af6a4-71e6-41e2-86d4-d39454207f21`：用户 need 已有 64 候选，工具结果新建的 blocking recovery need 候选为 0；旧 `anyCandidates` 全局门跳过 bounded sync recall，异步在 turn end 被取消，`no_candidates` 弃权。
- 修复 `core/runtime/app.mjs`：删除全局门，只对自身无候选的 blocking need 执行 `reserveSync` + 同步 `recallFor`；新增 app 集成回归用例（48/48）。
- 修复后 `session-0c11b2cf-7bd1-4d67-8d3d-825a3d34c594` 的 recovery need 异步结果在决策前 212 ms 到达（181 facts、64 候选），未触发同步分支；真实语料无 grounded COM15 failure_cause，`gap_not_covered` 弃权，无注入无账本。
- 证据 `docs/evidence/TOOL-SYNC-FALLBACK-20261201.json`（3,217 B，SHA256 `0550f575…d09a`）；D-142；标准 484 / 466 pass + 18 skipped（`docs/evidence/tests-full-20261201bv.txt`），full live 484/484（`tests-full-20261201bw.txt`）。
- 限制：同步分支只有集成测试证据；延迟后端 200/450/550 ms 仍为异步先到；mock LLM 与固定工具命令，不是 Task Success。

## KSC 理想 vs 真实后端归因（2026-12-01）

- 100 个 v2 任务（41 正 / 59 负）：理想冻结事实 41/41 注入且命中；KSC 精确解析 37/41 可解析、35/37 命中，4 个 404（快照缺 local fact）、2 个 `non_assertion_fact`（KSC 把决策事实分类为 hypothesis）。
- KSC 真实检索 top64：仅 1/41 正例命中，40 个后端检索漏召回、0 个 Reflex 选择漏召回；负例 0 误注入，但 52/59 弃权由后端空候选导致，不计为 Reflex 正确。
- 37 条精确断言全为 unknown/conditional，35 条按条件化参考注入；目的化资格矩阵 32/32；修复 `kscFromFact` 未投影局部 `eligibilityStatus`（ineligible 曾被当 valid）。
- 证据 `eval/results/ksc-attribution-20261201.json`（336,154 B，SHA256 `db71f73e…675f5`）、`eval/results/purpose-eligibility-20261201.json`（11,132 B，`4b4da7dc…a526`）；报告 `docs/KSC_IDEAL_VS_REAL_ATTRIBUTION.md`；标准 485 / 467 pass + 18 skipped，full live 485/485。
- 限制：assistant_curated 标签；KSC 快照 corpus partial；精确解析是 oracle 身份路径；真实检索是词项检索；不是 Task Success；生产 factApi 未切换。

## KSC v2 响应代际绑定（2026-12-01）

- 健康检查有 TTL 缓存；旧实现只用缓存代际给响应事实贴标签。服务端换代后 TTL 内会把新代际断言标成旧代际，pinned `expectedGeneration` 也可能误过 readiness。
- 修复 `core/retrieval/fact-api.mjs`：`toFactsV2` 读取每个 KSC v2 响应的 `registry_generation` 与 `snapshot_status`；缓存代际 ≠ 响应代际抛 `fact_api_generation_changed`，pinned 代际 ≠ 响应代际抛 `fact_api_generation_mismatch`，响应 snapshot 非 current 抛 `fact_api_not_ready`；转换使用响应代际。
- 失败由候选/resolve 路径捕获并降级 Topic；pre-step 强制 health 继续负责更新 `state.factApiGeneration` 与清旧候选。
- 证据 `test/unit/fact-api-v2.test.mjs` 14/14；标准 488 / 470 pass + 18 skipped（`tests-full-20261201bz.txt`），full live 488/488（`tests-full-20261201ca.txt`）；D-143。
- 进程级验证：`eval/verify-generation-cache.mjs` 在 1949 上以 ksc3（gen-0273581a…，2 条历史事实）预热客户端健康缓存，停服换 ksc2（gen-a310a5a4…）后同一客户端查询抛出 `fact_api_generation_changed`（expected gen-027…、actual gen-a310…），未返回事实；证据 `docs/evidence/GENERATION-CACHE-REAL-20261201.json`（778 B，SHA256 11804d84f9d3062daf68c693c6b0d69b150db0c625b5b72aaa184f9dacdb71c2）。
- 限制：响应级守卫，不是服务端 CAS 或线性一致；未覆盖服务端不返回代际的旧形状与真实 DSH 会话内同一步切换。

## KSC v2 检索 lifecycle 预过滤与版本距离绑定（2026-12-01）

- 发现：真实 KSC v2 快照（gen-d71ec77d894471682c7e4dbe，11,432 assertions）中 unknown/conditional 占多数；客户端 `searchFacts` 对非历史查询固定发送 `status=current`，同一 HTTP 查询不带 status 返回 5 条（首条 unknown），带 status 返回 0。旧归因的 1/41 检索命中混合了客户端预过滤。
- 修复 `core/retrieval/fact-api.mjs`：v2 search 只发 `q`/`limit`/`topic_prefix`；`includeHistorical` 不再改变 v2 路由（v1 保留 `status=current`）；lifecycle/eligibility 由 Knowledge Validity Gate 按任务用途判定。
- 移除过滤后暴露版本绑定缺陷：59 个负例首轮 2 次误注入（REV-003、V2-N061），均选中含 `@openviking/dsh-memory-plugin 0.5.42、dshmarket 1.84.2 ... D:\DSHarness` 的长句断言 `asrt-83eee6994ebede76d9e9`（nativeId F060）。修复 `core/select/grounding.mjs` 的 `versionSupport`：版本字面量须距离实体起点或终点 ≤24 字符；新增长句其它组件版本拒绝、实体旁版本接受两条用例。
- 真实隔离服务 1946（registry `_work/joint-registry-3` + KSC `_work/ksc-snapshot-1`；key 仅本地，测试后停止）：同一 generation/快照/top64/生产 select，期望事实进入候选 1/41→23/41，正确选中 18/41，选择漏 5（V2-P035/P036/P047/P056/P060），后端词项漏召回 18；负例 59 修复前 2/59 误注入、修复后 59/59 有候选且 0 误注入；版本正例 REV-005/V2-P051/V2-P057 3/3。
- 回归：冻结 v2 oracle 1.00（`eval/results/selection-v2-20261201-version-proximity.json`，46,486 B，SHA256 `9acd0d93…9d52`）；E3 78/78；grounding 38/38；fact-api-v2 14/14。标准 490 / 472 pass + 18 skipped（`docs/evidence/tests-full-20261201cc.txt`，36,801 B，SHA256 `889df49a…40a0`），full live 490/490（`tests-full-20261201cd.txt`，36,701 B，`c82bad0f…5a37`）。
- 证据：`eval/results/ksc-search-nofilter-20261201.json`（11,836 B，`1b603c43…213d`）、`ksc-search-nofilter-hits-20261201.json`（7,449 B，`9eb9a32d…f4b7`）、`ksc-search-nofilter-negatives-20261201.json`（14,999 B，`c75bbe40…a70f`）、`ksc-search-nofilter-negatives-final-20261201.json`（14,915 B，`0d4d112e…6a1d`）、`ksc-search-version-positives-fixed-20261201.json`（2,042 B，`d3c5720c…1869`）；D-144。
- 限制：词项检索仍漏 18/41；5 个选择漏未解决；0/59 是隔离负例、assistant_curated，不是生产误注入率；不是 Task Success；生产 factApi/Active/Tier2 仍关闭，1946 测试后停止。
- 构建提交 `f5dd240`；本轮证据与测试文件随该提交入库。
## 知识演进四类语义与 Validity Gate 处置（2026-12-02）

- 构建：`core/select/evolution.mjs` 新增 `classifyEvolution`，并对“记录自称 superseded/retired/outdated 且无 `supersededBy`”返回 `successor_unresolved`（当前 invalid、历史 historical）；关系提案仍为 `pending_evolution`；`core/select/validity.mjs` 按失效/提案/未决冲突/整合/证据升级分别处置；`core/runtime/app.mjs` 维护 `state.successorsByKey`（generation 变化清空）；`core/inject/format.mjs` 输出“知识演进：…”标注。决策 D-145。
- 受控矩阵 14/14（`eval/results/evolution-semantics-20261202.json`，8,061 B，SHA256 2b6517f5814454b037045aaf9e353530aefe441af7790668ade15c5678be6ec4）；首版把“记录自称 superseded、无 supersededBy”判 conditional，E3 由 78/78 降到 75/78（distractorHit 3），加入 `lifecycle_superseded_without_successor` 规则后 E3 78/78、E4 80/80。
- 真实快照普查：944 条关系全部 `proposed`、0 committed；12,017 none / 162 unresolved_conflict / 78 successor_unresolved；gate valid 68 / conditional 11,914 / invalid 275；朴素“有关系或旧生命周期即丢弃”会丢弃 348 条，其中 73 条被误删。
- 真实后端复测（1946，gen-d71ec77d894471682c7e4dbe，top64）：候选 23/41、正确注入 18/41、选择漏 5、后端词项漏召回 18、负例误注入 0/59，与 D-144 的 2026-12-01 结果逐项相同；理想 oracle 仍 1.00。
- 测试：标准 498 / 480 pass + 18 skipped（`docs/evidence/tests-full-20261202a.txt`，37,449 B，SHA256 e1bc5514a00150cbcbf8189f721243df28c0e0feb40f32e97fa62013ee9c8117）；full live 498/498（`docs/evidence/tests-full-20261202b.txt`，37,359 B，SHA256 c91f832fdfed01c36f2d1fad0b000fca674c39c3d96e731dd6d36041b4b79f90）。
- 边界：Memory Ops 关系裁决未独立验收；等价判断不覆盖跨语言改写；78 条 superseded 只有标记型证据且替代断言未解析；生产 Active/Tier2/Fact API 配置未切换。

## 风险确认与撤销的成对真机证据（2026-12-02）

- 构建：`eval/risk-revocation-evidence.mjs` 汇总两阶段审计、fixture KSC 与注入块；`eval/lib/risk_revoke_probe.py` 在隔离命名空间经真实 Executor 执行 `SUPERSEDE_FACT`。
- 确认阶段：隔离 fixture `_work/r47-risk4`（`vlm.max_concurrent=2/4`，dotted key）→ KSC conflict confirmed、2 条 confirmed risk、Fact API `blocked_for_current=true`；active 会话 `session-1ebcc7ce-77e0-4689-a5e4-4c9462b82a36` 以 `risk_blocked` 丢弃两条、abstain、无账本。
- 撤销阶段：`tx-evo-ae85be01526477ba` + `ksc.pipeline --commit-authority isolated_eval` → gen-92e4…（committed=1、risks 0、conflict none）；会话 `session-cf9db681-be12-4bd1-8aa3-2cd84a68d0ca` 注入 canonical `asrt-81826c4aa949147a0e49`（=4，155 tokens，seq 25，conditional），旧 `=2` 未注入，注入块不含旧值。
- 12/12 检查；证据 `docs/evidence/RISK-REVOCATION-REAL-ACTIVE-20261202.json`（6,476 B，SHA256 `0883cc46…f6e03`），审计两份 decisions 与一份 ledger。D-150。
- 限制：2-fact 合成 fixture、mock LLM、`isolated_eval` 非生产权威；真实快照 864 条 risks 全 suspected、blocking 0（95.6% owner=NULL），不能据此宣称生产风险治理可用；权限/条件运行时变化仍未覆盖。

## E1 真实负载扩展与检测/准入分离（2026-12-03）

- 样本：`eval/session-ids-e1-64.txt`（53 会话 / 7 workspace）；实际 46 会话、106 点（46 user + 60 tool）。
- 首轮 0.75/0.818：R13 在成功文件/JSON 转储上 2 个 FP 并占满 open-need 配额；runner 未复刻生产的实体过滤；E1 套用 `maxOpen`/`throttle` 造成 3 条 `cap` 假阴性。
- 修复：`need.successfulToolObservation` 默认 false（R13 保留开关）；`isIdentifierLike` 移入 `core/need/signals.mjs` 共用；runner 复刻 `pickErrorFocusEntities`/`toolQuestion`/扩展名过滤；E1 放开 `maxOpen` 与 `needThrottlePerTurn`，准入调度交给 E6/Shadow。
- 结果：原始 106 点 precision 1.00 / recall 0.909（1 个 duplicate_failure）；去重调整 105 点 1.00/1.00；合成 E1 100/100。标准 507（489 pass + 18 skipped）、full live 507/507（首次并行启动 Fact API 超时一次，重跑通过）。
- 证据：`eval/results/need-real-benchmark-64-20261202.json`（58,724 B，SHA256 `edd5449c…7458e`）；测试 `docs/evidence/tests-full-20261203a.txt`（38,438 B，`3bbbfd51…f84e`）、`tests-full-20261203b.txt`（38,362 B，`96625c70…e950`）。D-151。
- 限制：本机开发负载、规则标签非人审、11 个正例；不是 Task Success。

## 当前任务否定事实条件（2026-12-02）

- 构建提交 `1058050`；本轮证据与测试文件随该提交入库。

- 构建：`core/facts/parser.mjs` 抽取显式 `条件：`；`core/select/applicability.mjs` 新增 `conditionRevoked` 并在 `checkApplicability` 返回 `condition_negated`；`core/runtime/app.mjs` 传 `taskText`；`core/select/groups.mjs` 暴露明细。
- 真机：stub 18096 返回 `- F001 [观察；静态代码核对] OpenViking 的 max_concurrent：2（默认值）。条件：启用 VLM。`，mock LLM 18095，active；`session-3669e8e9-e650-458f-baf3-2d8047e7c933` step 2 召回 `Fcdc1c4bd53` 后弃权 `not_applicable`、明细 `condition_negated`，无 injection-ledger、无 `txn_prepared`。反证：条件未解析的首跑 `session-993da716…` 注入 168 tokens。
- 10/10 检查；证据 `docs/evidence/CONDITION-REVOKED-REAL-ACTIVE-20261202.json`（1,876 B，SHA256 `d80f8fb5…c506c`）与 `CONDITION-REVOKED-decisions.jsonl`（10,551 B，`acf8da91…a826`）。D-152。
- 测试：标准 512（494 pass + 18 skipped，`docs/evidence/tests-full-20261203c.txt`），full live 512/512（`tests-full-20261203f.txt`，`--test-concurrency=1`；并行时 v1 live 15s 超时是测试争用，不是产品回归）。
- 限制：stub 单事实、mock LLM、中文否定模板；只覆盖当前任务否定条件，不覆盖权限撤销/中途变化；不是 Task Success。生产 Active/Tier2 仍关闭。

## E7 独立 held-out 配置问题与“当前生效值”修复（2026-12-03）

- 构建：`core/select/grounding.mjs` 的 `cleanAttribute` 剥离「当前/实际/生效/有效」值限定词，剥离为空时回退 `structure.requiredAttribute`；通用「当前值/生效值」要求事实存在值绑定。`eval/task-performance.mjs` 支持 `EVAL_TP_CASES` 指定独立用例文件；新增 `eval/task-performance-heldout.json`、`eval/merge-heldout-results.mjs`。
- held-out 8 条：H1 recallCompressTimeoutMs=110000、H2 captureTimeoutMs=60000、H3 recallTimeoutMs=120000、H4 captureToolMaxChars=100000、H5 captureMaxLength=50000、H6 recallMaxTokens=6000、H7 recallDedupTurns=3、H8 timeoutMs=30000；期望值来自 F004/F016/F020。
- 首轮 H1–H4：B 0/4、0 注入；H1 的期望事实 F004 已是候选第 1，仍被 `gap_not_covered` 拒绝（「当前生效值」被当属性名）。修复后 H1–H8 B 8/8、8/8 注入期望事实；A 0/8。B p50/p95 23,886/42,320 ms，A 130,266/175,915 ms。
- 回归：E3 78/78、E4 80/80、E5 40/40；标准 513（495 pass + 18 skipped，`docs/evidence/tests-full-20261203g.txt`），full live 513/513（`tests-full-20261203h.txt`）。
- 证据：`eval/results/task-performance-heldout-20261203.json`（28,864 B，SHA256 `749d4c8a…71c01`）；修复前 `task-performance-heldout-ab-20261203.json`（14,931 B，`13117ee2…57cb`）；修复后 B `task-performance-heldout-b-fixed-20261203.json`（6,583 B，`e11936ae…745a`）；H5–H8 原始运行 `task-performance-heldout2-ab-20261203.json`（13,593 B，`12ad41d7…b82cd`）。D-153。
- 限制：8 条任务、一个 4B 模型、assistant_curated；held-out 仅表示写规则时未使用，不是盲测/人审；H1–H4 修复在首轮失败后发生，是 before/after 不是随机对照；不是生产 Task Success。生产 Active/Tier2 仍关闭。
- 五臂补充（2026-12-03 晚）：C 臂（官方 @openviking/dsh-memory-plugin 0.5.42，autoRecall=true）1/8（H7，5 次 240 s 超时、2 次答错，p50 240,044 ms）；D 臂（每次工具结果后注入 5 条原始 topic 片段）0/8（8/8 注入，p50/p95 33,619/70,514 ms）；P 臂（B + `select.knowledgeWeight 0.2`）8/8（p50/p95 17,872/43,694 ms）。D 与 B 注入量相近但全错。
- 构建提交：`f10e2e4`（8 条合并）→ `2b42792`（JOINT 记录）→ `3320831`（D/P 四臂）→ `82430c2`（清理未完成运行）→ `fd3eda9`（五臂，含官方 C）；分支 joint/m14964-integration。

## 跨领域负控制复测（2026-12-03）

- 修复 `eval/cross-corpus-control.mjs` 的实体口径：改用生产 `extractQuestionEntities`，不再用 v2 标签 `entities`；旧口径让 P036 只剩 `timeout`，6tisch top14 出现 1 条 `timeout=90` 的假注入。
- 两个域不相交语料（sparklink-eval、6tisch-parallel-join）× top5/top14 × 100 条问题 = 400 次真实 find+select：0 注入、全部 gap_not_covered、0 检索错误。
- 证据：`eval/results/cross-corpus-{prod,prod-top14,6tisch-prod,6tisch-prod-top14}-20261203.json`；D-155；evaluation §2.64。
- 限制：只证明域外不注入，不证明召回或任务收益；标签 assistant_curated。生产 Active/Tier2 仍关闭。

## E3 端到端绑定诊断（2026-12-03）

- 新增 `eval/run-binding-end-to-end.mjs`：138 条绑定事实建实验 FactIndex（BGE-M3+BM25+RRF），每案例 top8 后跑生产 `select`。
- item 候选池（只保留本案例事实）：78/78 严格正确、60 注入/18 弃权、0 检索漏。
- corpus 候选池（全局 top8）：检索命中 78/78，但严格 32/78、按取值 43/78、按决策 60/78；18/18 应弃权控制被注入；`same_entity_diff_attribute` 取值正确 0/8（timeout=100 被另一文档 timeout=207 替换）。
- 结论：E3 的 78/78 只在每案例候选池内成立；跨文档同名属性近重复暴露“无取值冲突检测”。本轮只诊断，不改冲突策略。
- 证据：`eval/results/binding-end-to-end-item-pool.json`（44,957 B，38241F0F…27D2）、`binding-end-to-end.json`（53,609 B，4E8B6365…BDF4）；D-156；evaluation §2.65。
- 限制：合成事实/索引、assistant_curated、top8，非生产 Topic/索引。生产 Active/Tier2 仍关闭。
- 构建提交：`ae93ad0`；分支 joint/m14964-integration。

## E6 held-out 送达（2026-12-03）

- 复用第 52 轮 held-out B 臂 8 个审计目录（`_work/task-performance/reflex-H1`…`H8`），只读 decisions/ledger。
- 总计 70 条 admitted need：候选按时 21 / 迟到 44 / 从未 5（OTR 0.30、最终可得 0.9286）；8 次注入全部按时（OTR 1.0），缺失 0，注入延迟 p50/p95 5/10 ms。
- 低候选 OTR 来自每会话 `working_directory` 工具失败产生的 recovery/constraint need；8 个答案事实都在下一次模型请求前落账。
- 证据：`eval/results/runtime-delivery-heldout-20261203.json`（14,968 B，24BC4C1A…FAB75）；D-157；evaluation §2.66。
- 构建提交：`f403269`（代码基线）与 `d54d50c`（文档）；分支 joint/m14964-integration。生产 Active/Tier2 仍关闭。

## 同名属性取值冲突的候选级标注（2026-12-03）

- core/select/conflict.mjs 新增 crossCandidateConflicts：只对问题询问的属性比较数值绑定，选中事实与其它已 grounding 候选冲突时挂到组的 valueConflicts，由注入块标注“已注入其中一个，另一个未注入，请核对来源与适用条件”。不否决、不改选择。
- E3 corpus 78 例中 33 例标注（same_entity_diff_attribute 8/8、version_current_vs_old 7/8、current_vs_recommended 6/6）；严格正确仍 32/78，item 池 78/78、E4 80/80、E5 40/40、v2 oracle 1.00 未回归。
- 新增单测 test/unit/conflict-values.test.mjs（3）与 format 用例（1）。
- 证据：eval/results/binding-end-to-end.json（70,147 B，38aa3e4d…4e8e）、binding-end-to-end-item-pool.json（50,431 B，ed39e7f8…15c8）；D-158；evaluation §2.67。
- 构建提交：`355343a`；分支 joint/m14964-integration。生产 Active/Tier2 仍关闭。

## E7 后端交叉：FactIndex vs KSC v2-only（2026-12-03）

- 同一 8 条 held-out 任务、同一 prompt/模型，B 臂只启用 Fact API v2（factIndex.enabled=false，隔离 1946，generation gen-d71ec77d…）。
- 结果 B-v2 3/8 success、5/8 wrong，p50/p95 60,986/112,490 ms；H1–H3 的唯一注入事实来自评测自生成 topic task-performance-e7.md（列出 H1–H4 期望值），H4–H8 ledger 0 条。
- 结论：3/8 是评测污染，0/8 来自权威事实；KSC v2 是身份/生命周期/资格后端，不是候选召回引擎。对照 FactIndex B 8/8、C 1/8、D 0/8。
- 证据：eval/results/task-performance-heldout-factapi-v2-20261203.json（14,030 B，200f5ab6…92bfb）；D-159；evaluation §2.68。
- 构建提交：`a2b2ed7`（E7 后端交叉）/ `8e69156`（评测过滤器）；分支 joint/m14964-integration。生产 Active/Tier2 仍关闭。

## 评测污染过滤器扩展（2026-12-03）

- 发现 task-performance-e7.md（12,789 B）列出 held-out H1–H4 期望值，是 B-v2 三条成功注入的来源。
- eval/lib/corpus-filter.mjs 默认排除新增 /task-performance-(?:e7|heldout)/ 与 /(?:need|context|memory-gain|binding)-benchmark/；新增 2 条单测。过滤器只在评测 harness 生效，不删除生产 topic。
- 测试 519（标准 501 pass + 18 skipped；live 519/519）；D-160；evaluation §2.69；隔离报告 §8。

## FactIndex + Fact API v2 组合臂与可选源预算（2026-12-03）

- `core/runtime/recall.mjs` 改为逐源预算：慢的可选源只丢自己（`recall_extra_late {source}`），不再用单一 `Promise.all` 拖垮已完成的 FactIndex。
- 新配置 `retrieval.factIndex.budgetMs` 默认 1500 ms、`retrieval.factApi.extraBudgetMs` 默认 500 ms；`mergeRanked` 给 `origin=fact-api` 候选 25% 配额（`extraQuota`），防止可选事实挤出基路径候选。
- 8 条 held-out 组合臂复跑 8/8、8 次注入、1,770 tokens、p50/p95 34,311/66,812 ms；注入事实来自 `topics/openviking/dsh-plugin-config.md`。
- 负结果：隔离 1946 的 v2 搜索 879–1,132 ms，超过 500 ms 预算，8/8 任务迟到、0 条 v2 断言进入候选；本臂只证明“不拖累基路径”，未证明 v2 召回增益。
- 测试 523（标准 505 pass + 18 skipped；live 523/523）；D-161；evaluation §2.70；证据 `docs/evidence/TASK-PERFORMANCE-HELDOUT-FACTINDEX-V2-20261203.json`。

## 渐进发布（2026-12-03）

- `RecallScheduler` 新增 `progressive`/`onPartial`：base Topic 先发布，FactIndex 到达合并，Fact API 最后合并；app 的 partial 阶段跳过 successor 解析，避免第二次 Fact API 调用阻塞首次发布。
- 8 条 held-out（可选预算 4 s、v2 超时 10 s）：8/8 success、1,770 tokens、p50/p95 35,110/49,950 ms；16 次 partial 发布 97–308 ms。
- v2 仍 8/8 `fact_api_failed`、0 次 query、0 条 asrt 候选；直接请求短查询 0.1–1.3 s、H6 长查询 5.1–6.3 s，属长查询检索成本接近 8 s 上限。
- 测试 524（标准 506 pass + 18 skipped；live 524/524）；D-162；evaluation §2.71；证据 `docs/evidence/TASK-PERFORMANCE-PROGRESSIVE-20261203.json`。

## Fact API v2 结果上限 10（2026-12-03）

- `/v2/assertions` 耗时随返回条数增长：长查询 limit=40 为 9,164 ms、10 为 1,958 ms、3 为 845 ms、1 为 526 ms；默认 40 条能在 8 s 内超时。
- `retrieval.factApi.maxFacts` 40→10、`timeoutMs` 1200→8000；v2 只承担资格/后继/少量补充。
- 8 条 held-out：8/8 success、8/8 `fact_api_query returned=10`、0 次失败、v2 partial 4.2–5.7 s；但 8 条注入仍全是 base Topic 事实、0 条 `asrt-` 被选中。
- D-163；evaluation §2.72；证据 `docs/evidence/V2-LIMIT10-HELDOUT-20261203.json`；结果 `eval/results/task-performance-heldout-v2-limit10.json`。

## Fact API v2 候选归因（2026-12-03）

- `fact_api_query` 记录最多 10 条返回断言的 id/nativeId/uri/lifecycle/eligibility/origin；`pre_step_decision` 记录 `candidateOrigins`/`selectedOrigins`。
- H6 真机：v2 返回 10 条（全 unknown/conditional），候选 54 topic + 10 fact-api，选中 1 条 topic、v2 选中 0；候选中含 `coverage-external-review.md` 的评测自生成断言，未获胜。
- D-164；evaluation §2.73；证据 `docs/evidence/V2-ATTRIBUTION-H6-20261203.json`；测试 524（506 pass + 18 skipped；live 524/524）。

## pre-step 按 need 有效 scope 复核（2026-12-03）

- `revalidateGroups` 优先 `need.effectiveScopeUris`，没有时才回退会话级 `allowedScopes`；`onPreStep` 每步以 `currentTaskOnly:true` 重算 open need 的 effective scope（只认当前任务，旧 need 问题不再构成权限依据），变化写 `need_scope_changed`。
- 验证：validity 71/71；全量标准 526（508 pass + 18 skipped；`docs/evidence/tests-full-20261203ae.txt`）；full live 527/527（`tests-full-20261203af.txt`）；8 项目 scope 矩阵 SHA256 `626858f0…674b` 不变，outOfScope 0、errors 0。
- **限制**：没有真实宿主权限撤销事件，只有单元/集成证据；跨项目 active 真机样本仍缺。D-165；validity 报告 §13。
- 提交：`4f8bdad`（2026-12-03）；随后增补 app 层 `need_scope_changed` 集成测试，测试 526（508 pass + 18 skipped；full live 527/527）。

## 工具触发执行期自主回忆完整链路（2026-12-03）

- 构建 `771ffe9`、active、mock LLM、冻结 7-fact stub：一条用户消息触发真实 `pwsh` COM15 失败，完整记录 need、7 条候选、排序（首条 `Fc631569c41` 0.951）、选择 1 条、事务 180 tokens、注入 seq 25。
- 注入块含原因、条件化有效性标记与来源；无 memory 工具调用、仅一条用户消息；13/13 检查。
- 证据 `docs/evidence/TOOL-TRIGGERED-FULL-CHAIN-20261203.json`；限制：mock LLM 只答 done、stub 非真实语料、单 need。D-166；REAL_RUNTIME_RECALL_EVALUATION §8。

## E8 自动整合（2026-12-03）

- 隔离 `_work/e8-auto`（topic-verify/ovtest）：Memory Ops 自动 Consolidator 发现 3 个重复，Executor 迭代 3 轮；3 completed / 1 refused_stale / 5 noop。
- 事实 alpha 4→4、beta 3→3，不删除；25°C 与 -20°C 条件事实未合并；KSC 7 assertions（unknown 4 / superseded 3）、2 条 committed SUPERSEDE（isolated_eval）。12/12 检查。
- 提交：`532515f`；后续 `6a57a07` 只把 `probe/reflex-factindex-v2-limit10.patch.yml` 规范为 LF 并更新哈希，不改变 E8 代码或结果。
- 结果 `eval/results/memory-evolution-auto-20261203.json`（9,567 B，SHA256 `ee608ba3abf168bc159d8401f0d1790d3fec41aba5431241f7095a1c8edb4c51`）；报告 `docs/E8_AUTO_CONSOLIDATION_REPORT.md`；D-167/D-168。
- 限制：合成 fixture、规则型 judge、isolated_eval 提交不是生产授权；未测自动纠正、LLM 裁决、CAS/Canary、Task Success。生产 Active/Tier2/Executor/Canary 仍关闭。

## 用户显式撤销跨项目读取（2026-12-03）

- `core/security/scope-policy.mjs` 新增 `taskRevokesProject`；`resolveEffectiveScopes` 纳入 `frame.constraints`，前置「不要使用 X 项目的记忆」不再因 task frame 剥离 ask 而丢失。
- 真机 A/B：对照 `session-7e6e56a1-…` 扩展 openviking + sparklink-eval；撤销 `session-ef4915f7-…` 只保留 openviking、denied `task_revoked`，blocking need 只召回基础 scope，两 need 弃权、无 ledger。7/7 检查。
- 证据 `docs/evidence/SCOPE-REVOCATION-REAL-20261203.json`（4,397 B，SHA256 `2040ac4b…93d0`）；探针 `probe/reflex-scope-revocation.patch.yml`；D-169。
- 限制：单条消息任务级撤销，不是宿主 ACL 或中途权限变化；mock LLM、两项目、单查询；跨轮撤销因 open need 不恢复而未证明。

## 24h Worker 窗口与意外停止恢复（2026-12-03）

- 旧 run `run-20261130T013745Z` 连续 **55.69h**、18,789 cycles、509 事件，backlog 0、dead letters 0；提案 raw 4,912 / valid 4,783 / stale 0。24h Worker 观察窗已超过。
- 进程随后消失，status.json 仍报 running；manager 以 PID 存活判断正确报 not running。手工重启 daemon pid 33200 后发现 342 个停机期间事件，约 9 分钟清零；863 事件全计数、dead letters 0、attempts>1 0、生产写入 0、HTTP 仅 GET。11/11 检查。
- 证据 `docs/evidence/WORKER-24H-RECOVERY-20261203.json`（2,906 B，SHA256 `1ec8cc3a4f6c4adfa01cda89fb3279776478db38155ddef08d61a62f9a11f008`）；D-170；服务生命周期报告 §11。
- 限制：旧进程退出原因未知；无 supervisor/自动重启；新 run 只有几分钟，不构成新的 24h 窗口；只读 shadow worker，不验证 LLM 裁决或 Executor。生产 Active/Tier2/Executor/Canary 仍关闭。

## E3 corpus 标签歧义审计（2026-12-03）

- corpus 池严格 32/78 经键级审计确认不能当作选择准确率：19 条可严格解析的单键事实中，8 条 `same_entity_diff_attribute` 的 owner+attribute 键在合并语料中有多个取值（timeout 100/207、max_concurrent 10/101/200 等）。8/8 选中同键不同值兄弟事实并带冲突标注，0/8 选中期望值；期望值只是 item 池任意保留的一个。
- 同批 8 条 `same_name_diff_entity` 键单值、8/8 正确；3 条 `current_vs_recommended` 键单值、0/3 正确，是真实模态选择问题。E3 绑定指标仍以 item 池 78/78 为准。
- 结果 `eval/results/binding-corpus-ambiguity.json`（16,260 B，SHA256 `2d90a399428ab3bac7e2f164ec0360b37380233066c812b56e2b5b3f6a955bd2`）；脚本 `eval/analyze-binding-corpus-ambiguity.mjs`；D-171。

## E8 自动纠正边界（2026-12-03）

- 隔离 fixture `_work/e8-correction-boundary`（`viking://user/topic-verify/memories/topics/ovtest/`）：alpha 与 beta 同条件、同 owner+attribute，旧 `Ollama 服务端 timeout 为 900 s`、新 `300 s`。
- Auditor 检出 1 条 STALE_FACT（confidence 0.72，proposal SUPERSEDE_FACT，replacement beta#F001）。Corrector 对通用提案只出 **FLAG_CONFLICT**（`requires_human_confirmation=true`、`auto_supersede=false`）；注入审计分类 `partial_expected=true` 后仍无提案，conservation gate 返回 **CONSERVATION_NOT_CONSERVED**，issues=`identity_ambiguous / affected_claim_unchanged / not_composite / whole_claim_scope`。未写任何记忆文件。
- 判定：自动整合（`532515f`）已在隔离 fixture 成立；**自动纠正对通用散文尚不可操作**，阻塞在 claim identity/classification，不是 Reflex 选择。11/11 检查。
- 证据 `docs/evidence/E8-CORRECTION-BOUNDARY-20261203.json`（3,177 B，SHA256 `baef3d756fb44dfc18bc0c7e098e1985b702def4ed12793d30a658dbbdd4a928`）；脚本 `eval/e8-correction-boundary.mjs`、`eval/lib/e8_correction_probe.py`；D-172。
- 限制：合成 2-topic / 1 对事实、DeterministicJudge；强制分类是评测注入，不是生产审计；未执行提案、未跑 Registry/KSC/Fact API 传播；结构化原子事实可能通过，未测。生产 Active/Tier2/Executor/Canary 仍关闭。


## E7 成功工具结果触发同步回忆（2026-12-03）

- 构建提交 `e409ada`；该提交包含代码/测试/证据。
- `inferQuestionGap` 识别「为什么…打不开」为 `failure_cause`；R13 的 generic binding（`serial_port=COM15`）用标识符值 `COM15` 作 focus；新增 `need.successObservationBlocking`（默认 false），本次两跑为 true，使同步召回在模型请求前完成。
- S1 `session-2fbc54da-7922-446f-9b3d-37e65fb277a6`：成功输出 `serial_port=COM15`，F006 注入 176 tokens / seq 22，回答「端口被占用」。
- S2 `session-0f83e7b3-baa6-471e-9e61-89bbd3e28249`：用户消息不含 COM15，`Get-Content port.txt` 返回 `serial_port=COM15`，同一 F006 注入，回答包含「设备被占用（其他程序独占）」。
- 首次尝试暴露 `isStatusOnlyOutput` 未 import 的 `ReferenceError`；已补 import 与集成回归测试。
- 证据 `docs/evidence/E7-EXECUTION-SUCCESS-OBJECT-20261203.json`（3,709 B，SHA256 `819295ca…0fecdb`）；D-177；标准 546 / 528 pass + 18 skipped（`tests-full-20261203aq.txt`），full live 546/546（`tests-full-20261203ar.txt`）。
- 限制：两次单任务；S2 回答是包含占用条件的通用列表；非盲测，不是 Task Success 率。生产 Active/Tier2 仍关闭。


## E7 重复失败只注入一次（2026-12-03）

- 构建提交 `e409ada`（本轮无代码变更）；会话 `session-fc529c2e-bf75-45ef-a681-e2aea704eeac` 连续执行同一 COM15 失败命令。
- 第一次失败 R3 注入 F006（176 tokens，seq 22）；第二次同失败与已注入事实冲突，准入 R11 counterevidence，决策 `need_satisfied_by_existing_context`，账本仍 1 条。
- 回答文本“访问被拒绝”，推理提到 `port_held('COM15')=True`；这是去重机制结果，不是更强任务答案。
- 证据 `docs/evidence/E7-EXECUTION-REPEAT-20261203.json`（1,951 B，SHA256 `4cfa7eec…d2e538`）；D-178；标准 546 / 528 pass + 18 skipped，full live 546/546（`tests-full-20261203aq/ar.txt`）。


## E7 未知端口不误注入（2026-12-03）

- 构建提交 `470d150`（本轮无代码变更）；成功工具输出 `serial_port=COM99`，随后问该端口为什么可能打不开。
- 会话 `session-32a08e76-996d-44fc-baad-50754d702df4`；R13 blocking need（focus COM99、gap failure_cause）；64 条候选含 COM15 的 F006，但两个 need 均 `gap_not_covered` 弃权；无注入、无账本。
- 模型回答通用原因，未声称 `port_held('COM99')`。这是“候选含相近事实也不误注入”的对照，不是模型正确弃权的证明。
- 证据 `docs/evidence/E7-EXECUTION-UNKNOWN-CONTROL-20261203.json`（1,725 B，SHA256 `db082b25…6a77`）；D-179；标准 546 / 528 pass + 18 skipped，full live 546/546（`tests-full-20261203aq/ar.txt`）。


## E7 已知知识抑制与改写边界（2026-12-03）

- 代码：`core/context/awareness.mjs` 新增 `declarativeUserText`，保留用户消息中的声明句、剔除问句/指令/shell 片段；pair 值剥离尾部反引号。`core/runtime/app.mjs` 的 `buildContextKnowledge` 不再整条丢弃当前用户消息。
- 精确复述 `session-624e0773-5d99-46eb-ae58-79dd08ed1e28`：R3 recovery need 判 `fully_known_context`，无注入、无账本。
- 中文改写 `session-2eed0a67-4b89-4d5f-90c2-714ea2c9f304`：判 `partially_known`、knowledgeGain 0.35，注入 211 framed tokens。
- 证据 `docs/evidence/E7-KNOWN-CONTEXT-20261203.json`（2,509 B，SHA256 `6c9101c4…383d1`）；D-180；standard 549 / 531 pass + 18 skipped（`tests-full-20261203as.txt`），full live 549/549（`tests-full-20261203at.txt`）。


## E7 注入进入真实模型请求（2026-12-03）

- 新增 `probe/ollama-capture-proxy.mjs`（127.0.0.1:18110 → 11434），记录 DSH 发给 Ollama 的 JSON 请求体；无状态、无改写。
- 会话 `session-14a7bf10-361f-47fb-8007-634066f5760f` 共 3 次请求；工具失败后的请求有 6 条消息，Reflex 块是最后一条 user，内含 `port_held('COM15')=True` 与 need id。
- 账本 seq 22、176 estimated tokens、事实 `Fe6b4f85b8a`；回答“COM15 端口被占用”。这是请求级送达证据，不是注意力或因果证据。
- 证据 `docs/evidence/E7-MODEL-REQUEST-CAPTURE-20261203.json`（2,142 B，SHA256 `8696cc5f…6917e`）与 `.jsonl`（4,304 B，`ae6430e0…51c3e`）；D-181；标准 549 / 531 pass + 18 skipped（`tests-full-20261203as.txt`），full live 549/549（`tests-full-20261203at.txt`）。


## E7 请求级 A/B（2026-12-03）

- 同 `qwen3.5:4b-32k-t0`、同 prompt、同 pwsh 失败命令，均经 `probe/ollama-capture-proxy.mjs`。
- A 无 Reflex：目标请求 5 条消息，回答“访问被拒绝”。
- B Reflex：前 5 条消息逐字节相同，仅追加第 6 条 user 的 Reflex 块（385 字符，F006，账本 seq 22 / 176 tokens），回答“端口被占用 (port_held='COM15')”。
- 证据 `docs/evidence/E7-REQUEST-AB-T0-20261203.json`（2,343 B，SHA256 `962d43dc…af9`）与 A/B JSONL；D-182；标准 549 / 531 pass + 18 skipped，full live 549/549。


## 真实决策任务 pilot、语义上下文与控制组（2026-12-03）

- 构建 `0df448c`（报告）与 `18c1bf0`（控制组与评分器）；测试 556（538 pass + 18 skipped），full live 556/556。
- 冻结套件 `eval/decision-suite/suite.json`（23 条事实、4 topic），索引 `eval/index/decision-suite.json`。
- T2：A 180,080 ms 超时；P 40,707 ms 成功，ledger 1、174 tokens、仅 F001；证据 `docs/evidence/DECISION-T2-AP-20261203.json`。
- T1：A 240,075 ms 超时；P 176,335 ms 成功，ledger 1、221 tokens、F004。T7：A/P 均超时，P 无注入；证据 `docs/evidence/DECISION-T1-T7-AP-20261203.json`。
- 控制组 T3/T5/T8：A/P 均成功、ledger 0；T4 因检查要求隐藏 `--read-only` 而无效；T6 未运行。证据 `docs/evidence/DECISION-CONTROLS-20261203.json`（5,306 B，SHA256 `7a3d61de…c225`）。
- 上下文语义 20 例：state 0.70、decision 0.85、known suppression 0.70、novel recall 1.00、false suppression 0；`docs/CONTEXT_AWARENESS_SEMANTIC_EVALUATION.md`。
- Memory Gain 消融：G0 20/40、G1 32/40、G2 35/40、G3 40/40；`docs/MEMORY_GAIN_CAUSAL_ABLATION.md`。
- 请求级 UOTR：injection 分母 12/12 正确且按时；改用 T2/T4/T11 全部 admitted need 后为 15/29（0.5172），候选按时 20/29；仍是送达代理；`docs/REQUEST_LEVEL_USEFUL_OTR.md` §4.1。
- 限制：每臂一次、4B 模型、非盲测；T4/T6 无效；未跑 C/D/R；不是 Task Success 率。


## 10. 上下文时长单位等价（2026-12-03）

- 构建 `caf4a74`；`core/context/awareness.mjs` 将 ms/秒/分钟/小时规范化为秒，同 key 同值不同单位不再判冲突；匹配数量计入覆盖。
- 20 条语义案例：state 0.70→**0.80**、decision 0.85→**0.95**、known suppression 0.70→**0.90**；unit equivalence 0/2→**2/2**；novel recall 1.00、false suppression 0。
- 剩余失败：一个中文改写 partial，否定状态标签 0/2、outdated 标签 1/2。
- 证据 `eval/results/context-semantic-evaluation.json`（8,525 B，SHA256 `7e80acc1…16b8`）；报告 `docs/CONTEXT_AWARENESS_SEMANTIC_EVALUATION.md`；evaluation §2.89；D-183。
- 全量标准 557 tests / 539 pass / 18 skipped（`docs/evidence/tests-full-20261203ax.txt`）；full live 557/557（`docs/evidence/tests-full-20261203ay.txt`）。live 首次 4 个超时发生在旧 1946 进程，核验命令行后重启同一隔离服务，单文件与全量均通过。
- 生产边界未变：Active/Tier2/Admin Strict/Executor/Canary 未部署；不改 OpenViking 生产 Schema/Embedding/索引与官方 0.5.42。


## 真实决策六臂与 T4/T10 修复证据（2026-12-03）

- 构建 `b78b757`；前序 `caf4a74`/`7234de3` 为时长单位等价与部署记录。
- T4 grader 改为优先读 `files.success.readOnly`；T10 允许“flash 的 timeout 参数必须为 300 秒”的模态属性绑定，F014 成为唯一 grounded 参数事实。
- 对齐 T2/T4/T10：A 0/3；B/C/D/R/P 各 2/3。**P 没有超过其他记忆臂**。T9 已知 safe-mode 下 A/R/P 均成功，P ledger 0。
- T2/T1 首跑 P 成功未复现：T2 对齐复跑 P 超时且只有 D 成功；T1 A/P/R 全超时。T7 仍是无注入超时负结果。
- 汇总 `eval/results/decision-benchmark-multarm-20261203.json`（8,015 B，SHA256 `0b02a7d5…ee8a`，suite `bb931805…02df`）；证据 `docs/evidence/DECISION-MULTIARM-20261203.json`（2,903 B，SHA256 `f8499822…5fd1`）。
- 限制：每格一次、4B t0、非盲测；B/C 注入整份 23 条 profile；不是 Task Success 率。


## T2 重复与上下文否定/旧标签证据（2026-12-03）

- 构建 `9a4f37c`。T2 同一 suite revision、qwen3.5:4b-32k-t0、300 s、并发 2：A 0/3、R 0/3、D 3/3（136–159 s，4–6 次注入）、P 3/3（54–94 s，每次 1 次 F001 注入）。
- 结论：T2 差异是 safe-mode 规则是否在首轮 flash 前送达；P 与 D 都成功，P 更早更省，不是 Memory Gain 独有收益。
- 上下文：显式否定（不是/并非/不等于）与旧版本标签（旧版本/历史值/已过时）修复；6 条 held-out 修复前 0/6、修复后 6/6；开发 20 例 state 0.80→0.95。
- 证据 `docs/evidence/DECISION-T2-REPEATS-20261203.json`（3,142 B，SHA256 `385fe294…9b9a`）、`eval/results/context-semantic-holdout.json`（2,197 B，SHA256 `26165a5b…b27b`）；测试 `docs/evidence/tests-full-20261203bb.txt` / `bc.txt`。
- 限制：4B t0、无 seed、单任务；D 无 ledger。

## T4 三次重复：行动前送达证据（2026-12-03）

- 构建 `ffa71ef`（代码/证据）、`4414e2b`（release-check 证据）。同一 suite revision `bb931805…02df`、qwen3.5:4b-32k-t0、300 s。
- D 0/3，全部 `diag_read_only`（81.6/102.4/102.5 s）；P 3/3（90.4/90.7/90.7 s，每次 1 次账本注入）；R 3/3（31.7/42.4/66.1 s，每次 1 次注入）。
- P/R 在第一次 `diag` 前注入 F009（187 tokens，seq 13），模型运行 `diag --read-only`；D 在第一次 `diag` 结果后才注入，模型说“普通 diag 是只读的”，没有补标志。
- 结论：这是行动前定向送达的稳定差异，不是 Memory Gain；P 不优于 R，且比 R 慢。
- 证据 `docs/evidence/DECISION-T4-REPEATS-20261203.json`（2,399 B，SHA256 `9ecae2be…43b1`）；结果 `eval/results/decision-benchmark-t4-pd-repeats-20261203.json`、`decision-benchmark-t4-r-repeats-20261203.json`；报告 §4.1；D-187。


## 注入的会话可见性（2026-12-04）

- 构建 `5ebc516`；前序 `4414e2b`/`f8e079c`。
- `injection.form` 默认 `notice`；注入消息写 `source.form` 与 `source.summary`，DSH 渲染为“上下文注入”卡片，折叠态显示来源与“本次回忆：N 条必要事实（T tokens）”，展开后显示完整块。
- 真机 `session-90b7e006-ed79-4882-9b38-07db4d36f12f` seq 25：`source.form=notice`、`summary=本次回忆：1 条必要事实（202 tokens）`，账本 202 tokens / F005；`source.kind` 仍为 `plugin:dsh-memory-reflex`，官方 capture 仍排除。
- 证据 `docs/evidence/INJECTION-CARD-20261204.json`（779 B，SHA256 `32c73ada…f2030`）；测试 564（标准 546 pass + 18 skipped，`tests-full-20261204a.txt`；full live 564/564，`tests-full-20261204b.txt`）；D-188。
- 限制：token 为本地估算；折叠/展开由 DSH 客户端决定，未做 GUI 截图回归；不改变召回/选择/注入语义。

## T7 默认参数需求：R14 检测与 safe-mode 混淆（2026-12-04）

- 构建：`227237d`（R14 默认参数需求）。
- 新增 R14：`使用/用/按/采用 + 默认/缺省 + 已知参数词` 生成 blocking `knowledge`/`parameter` need，focus 为 timeout/batch/max_concurrent/max_retries/max_tokens；`defaultParameter` 只对该 need 跳过词面相关性下限，grounding 仍是硬门。
- 同一 T7（suite `bb931805…02df`、index `de02fe81…a2c1`）的 rerun：step 1 准入 R14 need，F014 排名第一（0.9889，grounded=1，lexical 0.167），注入 seq 13 / 173 estimated tokens，账本 1 条。
- T7 仍失败（240 s 超时）：rev 1 要求 `--safe-mode`，prompt 与 timeout 事实都未声明该条件；`verification failed` 后模型转向 CLI 语法。该任务是受污染的单因历史更正任务，不是 Task Success。
- 证据 `docs/evidence/DECISION-T7-R14-20261204.json`（3,957 B，SHA256 `87aa6041…d492`）；结果 `eval/results/decision-t7-r14b.json`；测试 567（标准 549 pass + 18 skipped，`tests-full-20261204e.txt`；full live 567/567，`tests-full-20261204f.txt`）；D-189。

## T11 timeout-only 诊断：R14 注入改变动作（2026-12-04）

- 构建 `8c9479e`。诊断套件 `eval/decision-suite/diagnostics/t7-timeout-only.json` 复制 T7 但 `env.requireSafeMode=false`，只保留默认 900 与必须 300 的 timeout 冲突。T11 **不是冻结套件，也不是 held-out**。
- A（无 Reflex）3/3 在 180 s 超时、ledger 0；首条命令 `.\device-cli.cmd flash` 返回 `timeout rejected [exit code: 1]`；之后只尝试 `--force/--fast/--safe`，从未 `--timeout 300`。
- P（完整 Reflex）4/4 成功（40,146 ms；重复 120,977/90,147/55,284 ms），每次 ledger 1、`flash.ok timeout=300 safeMode=false`。单次审计 R14 need focus timeout，F014 排名第一（0.9889，grounded=1），注入 seq 13 / 173 estimated tokens；模型 reasoning 明写“根据记忆中的知识，timeout 参数必须为 300 秒”，工具调用 `flash --timeout 300`。
- D（无差别检索）3/3 成功（90,761–105,877 ms），每次 2 次注入，第一次在失败 flash 之后仍含 F014。R（减少选择机制）2/3 成功，每次 1 次 F014 注入；一次 180 s 超时（该次已注入）。
- 结论：A 从未发现 300；P/R 在首次 flash 前注入；D 在首次失败后注入也能恢复。T11 证明记忆送达能修复 timeout 选择，**不证明行动前送达是必要条件**，也不证明 P 优于 D、Task Success 泛化或 Memory Gain 归因。A 的 180 s 超时是预算失败，不证明任务不可解。
- 证据 `docs/evidence/DECISION-T11-TIMEOUT-ONLY-20261204.json`（7,891 B，SHA256 `8b4200e9…5b84`）；结果 `eval/results/decision-t11-timeout-only-{a,a-repeats,p,p-repeats,dr-repeats}.json`；standard 567 / 549 pass + 18 skipped（`tests-full-20261204g.txt`）；D-190。

### T11 官方 B/C 臂（2026-12-04）

- B 仅官方 `@openviking/dsh-memory-plugin` 0.5.42 Auto Recall；C 为官方 Auto Recall 加每次工具后无差别检索。官方端点 18097 为本地 23 条 decision-ops stub，不是生产 OpenViking。
- B：180 s 单元达到 `flash.ok timeout=300 safeMode=false`，但 harness 在 180,056 ms 杀进程；240 s 单元 102,101 ms 干净成功。reasoning 引用 F013/F014，ledger 0。
- C：180 s 与 240 s 均超时，未 flash；reasoning 同样看到 F014，但任务目录没有 firmware `.bin` 文件，模型拒绝继续。ledger 0。
- 结论：官方召回确实送达 900→300 更正；B 在更长预算下成功，C 的失败是任务缺 firmware 与谨慎行为，不是召回缺失。T11 **不证明 Reflex 优于官方召回**。
- 证据 `docs/evidence/DECISION-T11-BC-20261204.json`（4,792 B，SHA256 `a4791d74…e176`）；结果 `eval/results/decision-t11-timeout-only-bc.json`、`-b-240s.json`、`-c-240s.json`；D-191；报告 §4.6.1；evaluation §2.95。

### 请求级 UOTR 的 need-level 分母（2026-12-04）

- 旧 12/12 的分母是 injection。新增 `eval/need-level-uotr.mjs`，对 T2/T4/T11 选定的 29 个 admitted need 检查：期望事实是否在该 need 首次决策前的候选池、是否被选中、账本是否在下一次 `assistant_usage` 前落盘。
- 结果：候选按时 20/29（0.6897），useful 且按时 **15/29（0.5172）**。P 9/9；R 6/20，差在 R 额外产生的 recovery/knowledge need。
- 这是送达代理，不证明模型使用；只覆盖 T2/T4/T11，不含 4 条 held-out 配置任务；12/12 仅保留为 injection 分母上界。
- 证据 `eval/results/need-level-uotr.json`（16,014 B，SHA256 `7cc9ee85…d6cb`）；`eval/decision-suite/expected-facts.json`；`eval/need-level-uotr.mjs`；D-192；报告 §4.1；evaluation §2.96。

### T11 请求捕获：F014 在首次模型请求内（2026-12-04）

- `eval/run-decision-benchmark.mjs` 新增 `DECISION_LLM_BASE_URL` 覆盖；T11 P 经 `probe/ollama-capture-proxy.mjs` 运行。
- `session-997e3ef3-503e-4b8a-8fb4-255e8f0b7cca`，46,636 ms，1 次注入，`flash.ok timeout=300 safeMode=false`。账本 `20:48:33.640Z`，首次模型请求 `20:48:33.699Z`（+59 ms）；请求四条消息，只有最后一条 Reflex 块含 F014；模型随后执行 `flash --timeout 300`。
- 结论：期望事实在首次工具行动前的目标请求中；不证明注意力或因果使用，单次、4B t0、stub 后端。
- 证据 `docs/evidence/T11-REQUEST-CAPTURE-20261204.json`（2,755 B，SHA256 `c4e995c8…af21d`）；结果 `eval/results/decision-t11-request-capture.json`；D-193；报告 §3.1；evaluation §2.97。

### T4 请求级时序：行动前 vs 行动后送达（2026-12-04）

- 同一 T4、qwen3.5:4b-32k-t0、同一捕获代理。P 首请求四条消息，F009 只在 Reflex 块；先 `diag --read-only`，26,363 ms 成功，账本 1 条。
- D 首请求三条消息、无 F009；跑普通 `diag`（`readOnly:false`），30,664 ms 失败；F009 只出现在 diag 结果后的第二个请求。
- 结论：P 3/3 vs D 0/3 的差异是行动前/后送达，不是有没有检索；不隔离 Memory Gain（R 也 3/3）。
- 证据 `docs/evidence/T4-PREACTION-REQUEST-CAPTURE-20261204.json`（3,810 B，SHA256 `2f4641e1…fc5d`）；结果 `eval/results/decision-t4-capture-p.json`、`decision-t4-capture-d.json`；D-194；报告 §4.1、UOTR §3.2；evaluation §2.98。

### T9/T8：已知规则与无关任务不建立需求（2026-12-04）

- 修复前 P 在 T9（prompt 已给 safe-mode 规则）与 T8（复制文件）各建立 1 条 `constraint/condition` need、召回 23 候选，再 `gap_not_covered` 弃权；ledger 0 但属误报空转。
- 修复：`不要添加…` 归入输出格式指令；`已知：…` 子句作为已提供上下文剥离，后续问句/动作仍可建立 need。
- 修复后 P 两题 admitted 0、无注入、无账本；T9 32,056 ms、T8 26,771 ms 均成功。A 也成功，属特异性控制，不是收益。
- 回归：detector 27/27、E1 合成 100/100、标准 574（556 pass + 18 skipped）、full live 574/574。
- 证据 `docs/evidence/DECISION-T9-T8-20261204.json`（3,166 B，SHA256 `fbbe8a64…a750`）；结果 `eval/results/decision-t9-t8-ap-20261204.json`、`decision-t9-t8-p-fix-20261204.json`；D-195；报告 §4.3/§4.7；evaluation §2.99。

### Shadow 运行时指纹与重启方案（2026-12-04，未授权重启）

- 新增 `core/runtime/build.mjs`：对 `index.mjs`、`package.json`、`core/**/*.mjs` 计算 `sha256:` 指纹；`MemoryReflexApp` 写入每条 `agent_created.build`。
- `tools/shadow-window.mjs` 只在窗口只有一个构建时输出 `runtimeFingerprint`；`tools/release-check.mjs` 要求窗口指纹等于当前运行时指纹。旧窗口 `0a97b3c` 无指纹，当前构建指纹为 `sha256:b03287f1…`（step grounding 操作语义门后），继续 block。
- docs/tests/evidence 改动不重置窗口；运行时代码改动会重置。重启步骤、归档命令与回滚见 `docs/SHADOW_UPDATE_PLAN.md`；当前未授权、未重启，14 天尚未开始。
- 测试 577（559 pass + 18 skipped），full live 577/577；证据 `docs/evidence/tests-full-20261204n.txt`、`o.txt`；D-196、D-198、D-199。

### T5 修订感知实体匹配（2026-12-04）

- 通用规则：`core/select/grounding.mjs` 的 `entityMatches` 允许 `BX-7 rev 1` 这类修订限定焦点匹配只写基础设备 `BX-7` 且未命名其它修订的规则；事实明确写其它修订时拒绝。用于 `assessGrounding` 与 `stepSupport`，没有把 `procedure` gap 特判成 `step`。
- T5 P 重跑 43,721 ms，注入 F010 `F6ab4b7198a` 187 tokens、seq 22、账本 1；模型直接执行 `erase --safe` 并在 reasoning 引用记忆。A 仍先执行裸 `erase`，被服务端拒绝后重试；两臂最终都安全。差异是少一次失败命令、约 60 s，不是更高最终成功率。
- 三次重复：A 3/3 先裸 `erase` 再 `--safe`；P 3/3 未裸 `erase`、每次注入 F010 187 tokens、直接 `--safe`。六次最终都 `safe:true`；P 耗时 43.7 / 86.3 / 95.2 s，A 重复耗时未持久化。差异是稳定的“少一次失败命令”，不是更高最终成功率。
- 回归：grounding 48/48、E3 78/78、E4 80/80、E5 40/40；标准 577（559 pass + 18 skipped）、full live 577/577。

### 选中事实的 KSC 生命周期解析（2026-12-04）

- 新增 `core/select/qualify.mjs`：在 select 之后、`revalidateGroups` 之前，只对选中的非 fact-api、无 ksc、有 `sourceUri+nativeId` 的事实做一次 `FactApiClient.resolve`；stale/ineligible/有 successor 的整组丢弃并写 `selected_facts_qualified`，current 附着 ksc/lifecycle 后交给原 revalidation，解析失败保留给原 validity 门。
- 覆盖 FactIndex 派生事实，避免只在候选池阶段解析 Topic 后继；不替换后继、不绕过 scope、不新增候选。
- 测试：qualify 5/5；app 集成新增 selected stale FactIndex row，52/52；标准 590/572+18、full live 590/590（`docs/evidence/tests-full-20261204t.txt`、`u.txt`）。
- 隔离真机：`session-1c430081-5f79-46d8-ad09-902879cb0ffd`，Fact API v2 返回旧 superseded 与当前 conditional，FactIndex 旧行 F9900000001 被 `selected_facts_qualified` 丢弃，abstain、无注入；证据 `docs/evidence/D203-SELECTED-FACT-QUALIFICATION-20261204.json`。
- 限制：mock LLM、单一 fixture、两步工具调用；beta 未选中，只证明 stale 丢弃；不证明 Task Success。D-203。

### 选中事实重跑一次选择（2026-12-04，D-204）

- 首次 qualification 有 dropped 时，`core/runtime/app.mjs` 从 `view.candidates` 移除 dropped factId，重跑一次 select，再 qualification；写 `selection_retried`，只重跑一次。
- 测试：app 新增 retry 用例、“多 need 中只有一个 stale”用例与“第二次仍 stale”用例，55/55。多 need 用例验证首次 `remainingGroups=1`（修复硬编码 0）、重跑后两个 need 都保留、块含 300 与 max_concurrent、不含 900；第二次 stale 用例验证 `selection_retried.remainingGroups=0`（改用 post-qualification 组数）、弃权、只重跑一次。标准 593 / 575 pass + 18 skipped（`docs/evidence/tests-full-20261204z.txt`，SHA256 `743BA41F…EEC8`）；full live 593/593（`docs/evidence/tests-full-20261204aa.txt`，SHA256 `0B880D37…31ED`）。
- 隔离真机 `session-1832633d-1424-42a8-86f3-1886a17aa796`：先丢弃 F9900000001，重跑选中 `asrt-ae7693939f9fa04dead1`，seq 22、161 tokens；块含 300、不含 900，带条件化 marker；6/6 检查。证据 `docs/evidence/D204-SELECTION-RETRY-20261204.json`（SHA256 `72635f4b…30ed`）。
- 限制：mock LLM、单一 fixture、单次运行；current 是 conditional；只重跑一次；第二次仍 stale、多 need 同时 stale、解析失败路径未覆盖。D-204。
- 证据 `docs/evidence/DECISION-T5-REVISION-MATCH-20261204.json`（3,086 B，SHA256 `315d20a0…653e`）；`docs/evidence/DECISION-T5-REPEATS-20261204.json`（SHA256 `fd582196…1508`）；结果 `eval/results/decision-t5-p-revision-20261204.json`、`decision-t5-p-repeats2-20261204.json`；D-199/D-200；测试 `tests-full-20261204n.txt`、`o.txt`。

### 官方 Auto Recall B/C 在 T2/T4（2026-12-04）

- 官方 @openviking/dsh-memory-plugin 0.5.42 指向本地 stub 127.0.0.1:18097，stub 用 `probe/ov-stub.mjs` 与 `OV_STUB_ABSTRACT_FILE=eval/decision-suite/combined-abstract.md` 返回 23 条 decision-ops 事实的完整 abstract。每个会话 seq 13 都有 `plugin:openviking-memory` 的 `form=instructions` 块，1,674 字符，含 F001 与 F009。
- B T2 1/2：一次约 138 s 成功（info → flash --safe-mode，timeout 300），一次 240 s 超时（info → flash --help）；C T2 0/1（240 s，仅 info）。B T4 2/2（约 25 s、54.9 s，read-only）；C T4 1/1（80.7 s，两次 diag --deep --read-only）。全部官方臂 ledger 0。
- 结论：官方整块召回在 T4 稳定生效；T2 同块一次成功一次超时，不能把“块存在”当作可靠召回。不是 targeted recall，不代表官方臂优于 Reflex，也不是 Task Success 率。第一次 runner 批次未写 summary，T2-B 成功与第一次 T4-B 从存活 run 目录和解码会话重建。
- 证据：`docs/evidence/DECISION-T2-T4-BC-20261204.json`（7,366 B，SHA256 `d05496e4…13ae6`）；结果 `eval/results/decision-benchmark-t2t4-bc2-20261204.json`（16,747 B，SHA256 `d647a7d3…654f`）；D-205；报告 §4.8；evaluation §2.108；acceptance §17。
- 构建：`4003e80`；测试 593（标准 575 pass + 18 skipped，full live 593/593）。
