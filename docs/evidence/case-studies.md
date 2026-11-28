# Memory Reflex case studies

Generated: 2026-11-28T15:20:54.342Z

## CASE-A — human question, correct config fact

- session: 0e24406b-cb8c-466b-90d8-b937717c99ab
- message class: human
- step/turn: 1/1
- need: R1 · knowledge · gap parameter · blocking false
- entities: ["captureToolMaxChars","认值和上限是多少"]
- question (30 chars): captureToolMaxChars 默认值和上限是多少？
- query: captureToolMaxChars 默认值和上限是多少？ captureToolMaxChars 认值和上限是多少 参数 配置 值
- topics: viking://user/admin/memories/topics/openviking/context-notes.md (25915 chars, score 0.7178786396980286); viking://user/admin/memories/topics/openviking/topic-recall-capacity.md (7985 chars, score 0.7163589000701904); viking://user/admin/memories/topics/openviking/dsh-plugin-config.md (7031 chars, score 0.710358738899231); viking://user/admin/memories/topics/openviking/dsh-runtime-and-mcp.md (8780 chars, score 0.7086343169212341); viking://user/admin/memories/topics/openviking/legacy-events-20261127.md (16141 chars, score 0.7078106999397278)
- candidates: 419 · decision: inject
- selected:
  - F020 [109 tok] 代码路径确认生效的键：`captureMaxLength=50000`（`shared/capture-utils.mjs` 截断，默认 24000）、`captureToolMaxChars=100000`（默认 1000000）、`recallMaxTokens=6000`（`shared/recall-core.mjs`，默认 1600）、`recallQueryExpansion=auto`、`recallDedupTurns=3`（默认 5）、`recallCompress=off`（注入块为原始摘要）。
- top candidates by bigram containment:
  - F020 r=0.741: 代码路径确认生效的键：`captureMaxLength=50000`（`shared/capture-utils.mjs` 截断，默认 24000）、`captureToolMaxChars=100000`（默认 1000000）、`recallMaxTokens=6000`（`shared/recall-core.mjs`，默认 1600）、`recallQueryExpansion=auto`、`recallDedupTurns=3`（默认 5）、`recallCompress=off`（注入块为原始摘要）。
  - F107 r=0.63: 源码入口与签名：`MemoryTypeRegistry(load_schemas: bool = True)`（memory_type_registry.py L41-L45）；`load_from_yaml(yaml_path: str, replace: bool = False) -> None`（同文件 L140-L155）；`SchemaModelGenerator(schemas, template_context=None)`（schema_model_generator.py L75-L80）；`create_structured_operations_model(role_s
  - F108 r=0.593: 推荐最小隔离构造：独立 Python 子进程 + 内存 FS，不启动完整服务；`MemoryTypeRegistry(load_schemas=False)` 后 `load_from_yaml(topics_yaml)`；排他路由测试再载入 entities/events/preferences 实际 Schema；构造 `RequestContext(user=UserIdentifier("topic_test","topic_test"), role=Role.USER)` 与合成 `Message`（TextPart，不含生产内容）；`SessionExtractContextPro
  - F109 r=0.519: 必须配置的替身与防护：内存 FS 的 `read_file`（不存在抛 NotFoundError）、`write_file`（写字典并记录调用）、`ls`（返回直接子项 `{"name":...}`）、`rm(uri, recursive=False)`，所有方法校验 URI 只在 `viking://user/topic_test/memories/` 下；预取搜索覆盖 `provider.search_files` 只返回合成 fixture URI，不调用真实 `VikingFS.search`，保留真实 prefetch 与 `MemoryReadTool` 以测试 page_id 
  - F056 r=0.481: ov.conf 改动：`vlm.max_concurrent` 32（默认）→ 2；`vlm.timeout` 300 → 900；`vlm.max_tokens` 维持 2048（不升 4096）；`embedding.max_concurrent` 10（默认）→ 2；`semantic.max_file_content_chars` 30000 → 12000；`semantic.max_overview_prompt_chars` 60000 → 14000；`semantic.overview_batch_size` 50 → 25；`semantic.overview_max_ch
  - F038 r=0.444: 自动 commit 默认开启：autoCapture=true；turn/end 达 pending_tokens≥20000 提交，compaction/start 无阈值提交，dispose 最终提交（config-schema.mjs L128-L161、runtime.mjs L218-L280）；未读运行进程环境或成功日志，只能确认配置与代码启用。
  - F009 r=0.444: `D:\OpenVikingData\ov.conf` 修改：`vlm.max_concurrent` 32→2、`vlm.timeout` 300→900、`vlm.max_tokens` 维持 2048、`embedding.max_concurrent` 10→2、`semantic.max_file_content_chars` 30000→12000、`semantic.max_overview_prompt_chars` 60000→14000、`semantic.overview_batch_size` 50→25、`semantic.overview_max_chars` 40
  - F038 r=0.444: 12 项验收清单：1 doctor 可运行 PASS（plugin 0.5.42，baseUrl 1934）；2 ovcli 解析正确 PASS（credentialSource=ovcli，account=default/user=admin）；3 custom-memory 可读 PASS（5 个直接 yaml，无子目录/无 topics.yaml.txt）；4 Session API 接受 topics PASS（`memory_types:["topics"]`→200；`["bogus_type"]`→400 `Unknown memory_policy.memory_types`）
  - F026 r=0.407: 运行时旋钮对新会话已生效（`runtime.mjs:55` 每会话按 cwd 重解析），但 MCP 代理超时、技能挂载、子代理跳过等启动期项需重启 DeepSeek Harness Desktop 才统一；当前 DSH 进程在改配置前启动，本会话仍跑旧默认值（commit 20000 / capture 24000 / profile 10000 / timeout 10000 / debug off）。
  - F024 r=0.407: 重启后实测 Ollama 实参为 `-c 32768 -np 2`（每槽 16384，共 2 槽）；常驻模型 `qwen3.5:4b` 3.75 GB + `bge-m3-8k` 0.69 GB；嵌入延迟冷启 4s → 热 1.0s，4k 字符 1.06s；生成速度单请求 14.9 tok/s，两槽并发时约 5–7 tok/s/槽；重启后日志（16:13 起）ERROR 0、超时 0、overview 失败 0、413 0；配置回读 `max_concurrent=2 / timeout=900 / file_chars=12000 / batch=25` 全部命中。
- timeline after stimulus:
  - assistant/message step 1: 
  - tool/call step 1: {"command":"echo probe-ok","description":"Run probe echo"}
  - tool/result step 1: Error: sandbox-local: windows-acl workspace grant failed: Win32Error: SetNamedSecurityInfoW failed (Win32 5): grantWrite(D:\OpenVikingData\dsh-memory-reflex). The command did not run; check that the c
  - assistant/message step 2: 
  - tool/call step 2: {"command":"echo probe-ok","description":"Run probe echo"}
  - tool/result step 2: Error: sandbox-local: windows-acl workspace grant failed: Win32Error: SetNamedSecurityInfoW failed (Win32 5): grantWrite(D:\OpenVikingData\dsh-memory-reflex). The command did not run; check that the c
  - assistant/message step 3: done

## CASE-B — long human brief, constraint need, duplicate fact

- session: 9d5b2b78-4fad-4dde-a3df-c1250083e5f9
- message class: long_human
- step/turn: 1/1
- need: R2 · constraint · gap condition · blocking true
- entities: ["Phase","Worker","Shadow","m06216","memory_ops","event_worker.py","shadow_runner.py","OpenVikingData","production_shadow_worker.py","startup","watchdog","work","p59-shadow","Executor","session","fact_registry_v2.py","audit.py","consolidator.py","corrector.py","proposal_validator.py"]
- question (160 chars): Phase 5.9.3 生产只读事件 Worker Shadow 实现（用户 m06216 授权，生产只读）。 背景：memory_ops/event_worker.py 是 Phase 5.8.5 隔离执行器，明确拒绝生产环境，不能直接用于本任务；memory_ops/shadow_runner.py 是逐次报告式。
- query: Phase 5.9.3 生产只读事件 Worker Shadow 实现（用户 m06216 授权，生产只读）。 背景：memory_ops/event_worker.py 是 Phase 5.8.5 隔离执行器，明确拒绝生产环境，不能直接用于本任务；memory_ops/shadow_runner.py 是逐次报告式。 Phase Worker Shadow m06216 memory_ops event_worker.py shadow_runner.py OpenVikingData production_shadow_worker.py startup watchdog work p59-shadow Executor session fact_registry_v2.py audit.py consolidator.py corrector.py proposal_validato
- topics: viking://user/admin/memories/topics/openviking/memory-type-ownership.md (12589 chars, score 0.8102580904960632); viking://user/admin/memories/topics/openviking/memory-consistency-observability.md (34826 chars, score 0.8083201050758362); viking://user/admin/memories/topics/openviking/memory-extraction-isolation-test.md (1894 chars, score 0.8021742105484009); viking://user/admin/memories/topics/openviking/usage-guide.md (2382 chars, score 0.8018321394920349); viking://user/admin/memories/topics/openviking/dsh-runtime-and-mcp.md (8780 chars, score 0.7967712879180908)
- candidates: 333 · decision: inject
- selected:
  - F143 [288 tok] 用户规定 Phase 5.8.6 要求：验证 Session Commit → Topic Update → Memory Change Event → Fact Registry Update → Consolidation/Correction → CAS Transaction → Index Refresh → Automatic Fact Recall → Agent Answer 完整闭环；使用独立未见标注集重新验证语义质量，保留已知三个漏检案例作为回归测试；重点检查 legacy 写入无法绕过 Strict CAS、原生 MemoryUpdater 与 Executor 不发生 Lost Update、不同条件事实不被错误整合、源版本变化后旧事实索引不再注入、大型 Topic 具体事实能进入真实自动召回上下文、当前查询不使用已失效结论、历史查询仍能正确追溯、Worker 崩溃/重启/重复事件/索引失败不破坏知识完整性；调查生产服务此前原因未明的重启，仅做日志和运行状态检查，不擅自调整生产服务。
- top candidates by bigram containment:
  - F023 r=0.363: 用户最终执行指令：Baseline V2 冻结；在 `D:/OpenVikingData/consolidation/` 独立实现只读 Worker；基于 memory_diff.json 与持久化 checkpoint 增量处理；支持局部候选检索并保留手动全量审计；实现事实去重/冲突/丢失/跨类型冗余检测及 Topic 拆分合并与关联建议；输出结构化 JSON 与 Markdown 报告（含证据、目标 URI、SHA256、建议操作、风险、置信度）；严格区分语义重复/不同实验条件/历史版本/未验证假设；Worker 仅可读记忆并写自身报告与状态目录；隔离用户多场景多轮真实模型测试记录 Pre
  - F142 r=0.352: 用户规定 Phase 5.8.5 要求：根据 EVENT_DRIVEN_MAINTENANCE_DESIGN.md 实现完整 Worker；Session Commit 完成后仅处理 memory_diff.json 中的变化及局部相关 Topic；实现持久化队列、幂等、lease、失败重试、冲突重新分析、dead-letter、资源上限及紧急停止；维护操作必须携带来源与事务标识防止自触发循环；隔离环境允许执行完整自动整合、自动纠正及事务写回，生产环境保持只读、暂不启动常驻 Worker。
  - F013 r=0.342: Phase 5（基于 `memory_diff.json` 的只读维护建议报告）待用户确认后启动。
  - F153 r=0.333: 5.8.5 事件 Worker：32/32 单测通过；生产零写入归因；仅一次性隔离 CLI。
  - F172 r=0.319: 用户批准 Phase 5.9.3 事件驱动 Worker 在生产环境以强制只读模式持续运行（Shadow）：连接真实 Session Commit 和 memory_diff.json，自动更新派生 Fact Registry，生成整合与纠正 Proposal 但只记录不执行；生产 Executor 必须保持强制禁用，不允许通过配置或模型输出绕过；不依赖全库周期性 LLM 扫描。
  - F043 r=0.308: 用户要求不新建与 memory_ops 重复的工程，直接在 D:/OpenVikingData/memory_ops/ 下扩展：保留 monitor.py、audit.py、sources.py、common.py、ov_api.py，新增 fact_registry.py、evidence_resolver.py、semantic_judge.py、consolidator.py、corrector.py、proposal_validator.py、executor.py、rollback.py、shadow_runner.py；其中 fact_registry.py 最重要。
  - F179 r=0.308: 用户要求 Phase 5.9 最终提交 PHASE5_9_DEPLOYMENT_REPORT.md，明确回答七个问题：①真实 DSH GUI 是否已使用 Fact-level Recall；②大型 Topic 事实是否稳定进入实际上下文；③生产 CAS observe 是否正常运行、全部已观察写入路径是否完成版本适配；④Strict CAS 是否在生产服务隔离测试用户中真正生效；⑤真实 Session Commit 是否能自动驱动 Worker 和 Fact Registry 更新；⑥常驻 Shadow 是否稳定且零生产记忆写入；⑦是否具备启用生产 admin strict 和执行首个 Can
  - F113 r=0.304: 事件驱动维护设计 `memory_ops/EVENT_DRIVEN_MAINTENANCE_DESIGN.md`，仅设计，未启用。
  - F074 r=0.304: 交付文档：`D:/OpenVikingData/memory_ops/PHASE5_ACCEPTANCE_5_3_5_6.md`（Phase 5.3–5.6 验收报告）、`D:/OpenVikingData/memory_ops/README.md`。
  - F060 r=0.286: Phase 5.3–5.6 验收结论为条件性通过：隔离环境验证通过、生产只读能力可用；生产自动修正、定时任务、Baseline V4 均未批准；生产记忆未被修改（Auditor/Shadow 均 0 写入，Executor 生产后端直接拒绝），所有生产建议仍为 proposal_only；Baseline V3 保持冻结，Schema、服务端、DSH 插件、Memory Policy、quota、检索参数均未改。
- timeline after stimulus:
  - assistant/message step 1: Let me start by exploring the workspace to understand the existing code structure.

Let me look at D:\OpenVikingData, memory_ops, _work directories, and existing files like event_worker.py, shadow_run
  - tool/call step 1: {"description":"Explore OpenVikingData workspace structure","code":"const wd = await tools.working_directory({});\nconsole.log(wd);\n\nconst glob = await tools.
  - tool/result step 1: { cwd: 'D:\\OpenVikingData' }
[
 "memory_ops\\__init__.py",
 "memory_ops\\ov_api.py",
 "memory_ops\\sources.py",
 "memory_ops\\monitor.py",
 "memory_ops\\evidence_resolver.py",
 "memory_ops\\rollback.
  - assistant/message step 2: Let me read key files: event_worker.py, shadow_runner.py, common.py, ov_api.py, fact_registry_v2.py, audit.py, consolidator.py, corrector.py, proposal_validator.py, and look at _work dirs.

  - tool/call step 2: {"code":"const r = await tools.pwsh({ description: \"List _work and memory_ops dirs\", command: \"Get-ChildItem D:\\\\OpenVikingData | Select-Object Name,Mode |
  - tool/result step 2: 
Name                  Mode
----                  ----
_backup               d----
_baseline             d----
_skill_zip            d----
_system               d----
_work                 d---
  - assistant/message step 3: Let me read the key files. event_worker.py is 104KB (~2500 lines). Let me read them in chunks, and also read common.py, ov_api.py, shadow_runner.py, config.json, existing p59 dirs, and the deployment 
  - tool/call step 3: {"code":"const files = [\n \"D:\\\\OpenVikingData\\\\memory_ops\\\\ov_api.py\",\n \"D:\\\\OpenVikingData\\\\memory_ops\\\\shadow_runner.py\",\n \"D:\\\\OpenViki

## CASE-C — human question, version fact selected for limitations question

- session: 082bf401-9f34-45bf-a0a2-d226e894de3c
- message class: human
- step/turn: 1/1
- need: R1 · knowledge · gap parameter · blocking false
- entities: ["OpenViking","目前","构有哪些已知限制"]
- question (31 chars): 目前 OpenViking 自定义话题记忆架构有哪些已知限制？
- query: 目前 OpenViking 自定义话题记忆架构有哪些已知限制？ OpenViking 目前 构有哪些已知限制 参数 配置 值
- topics: viking://user/admin/memories/topics/openviking/topic-recall-capacity.md (7985 chars, score 0.8293288350105286); viking://user/admin/memories/topics/openviking/topic-memory-schema.md (10134 chars, score 0.8221195936203003); viking://user/admin/memories/topics/openviking/context-notes.md (25915 chars, score 0.8186452388763428); viking://user/admin/memories/topics/openviking/usage-guide.md (2382 chars, score 0.8149406909942627); viking://user/admin/memories/topics/openviking/memory-type-ownership.md (12589 chars, score 0.8113508820533752)
- candidates: 341 · decision: inject
- selected:
  - F021 [20 tok] 安装版本 OpenViking 0.5.3（_version.py L21）。
- top candidates by bigram containment:
  - F001 r=1: Validation A（新 DSH 会话自动召回）：新会话 `session-082bf401-9f34-45bf-a0a2-d226e894de3c`，问题「目前 OpenViking 自定义话题记忆架构有哪些已知限制？」，自动召回块 5723 字符，含 topics 7 条、preferences 1、resources 2；events/entities/cases/experiences/trajectories/tools/skills 均为 0。
  - F036 r=1: 用户规定剩余两项生产验证：验证 A 在 Windows DSH Desktop 新建会话询问已有长期记忆的真实技术问题（例：目前 OpenViking 自定义话题记忆架构有哪些已知限制？），检查 `recallExcludeUris` 已重新加载、相关 Topic 被自动召回、被排除旧类别未进入 Context、Agent 未依赖主动调用 MCP；验证 B 在新会话正常工作等待自然触发 Session Commit，检查 `memory_diff.json` 确认新增与更新全部属于 `topics`。
  - F012 r=0.519: 本机 OpenViking 版本为 0.5.3，支持原生自定义话题 Schema 与精确补丁；已新增 `topics` 类型，并收窄 entities/events 模板提取范围以避免技术知识重复落盘；已有记忆不批量迁移或删除。
  - F048 r=0.481: 用户依据验收结果判定 OpenViking 自定义 Topic Memory 已完成端到端验证、可进入正式使用阶段；原生架构基本满足设计目标，暂不需要修改 DSH 插件源码。
  - F002 r=0.444: 优先使用 OpenViking 原生提取引擎（SessionCompressorV3 → ExtractLoop → MemoryUpdater → SemanticQueue），通过自定义 `topics.yaml` 改变提取规则，而不是重写一套 Memory Agent；只有原生话题匹配准确率不足时才增加 Topic Resolver。
  - F055 r=0.444: 用户建议先冻结已通过测试的配置为 Baseline V1，再专门解决记忆质量问题而非继续改基础架构；核心问题已从“如何让 OpenViking 自动记忆”转为“如何长期保持知识准确性、一致性和低冗余”。
  - F001 r=0.407: 用户要求改造 OpenViking Schema 层，让记忆按话题（topic）提取，而不是按会话总结；核心原则：Session 是信息来源而非记忆组织单位，Fact 是知识更新最小单位，Topic 是持久化与演化单位，Consolidation 是增量维护而非反复总结。
  - F143 r=0.407: 目录级召回已生效：`search/find` 能返回 L0 记录——「有哪些 6TiSCH 电池免供电实验记录」→ `6tisch-battery-free/.abstract.md` 0.8472（第 1 位）；「sparklink-eval 主题目录总览」→ `sparklink-eval/.abstract.md` 0.8178（第 2 位）；「OpenViking 主题都有哪些方向」→ `openviking/.abstract.md` 0.8175、`tooling/.abstract.md` 0.7919。`content/abstract` 与 `content/overview
  - F024 r=0.407: 用户认为 OpenViking 默认多类型记忆体系未必适合其科研/代码开发/硬件逆向/长期项目用途，倾向精简为 Topic-first Memory：保留 topics（核心）、profile（严格限制）、preferences（严格限制）；禁用 entities、events、cases、trajectories、experiences 自动提取；tools、skills 保持关闭；identity、soul 保留静态文件不参与一般事实提取；并进一步倾向 Topic-only Memory（仅 topics 自动提取，画像与偏好人工维护）。
  - F040 r=0.407: 用户对已知问题的处理决策：Nova 被并入 Orion 记录失败案例暂不改 Schema；来源不可用占位保留未知来源状态、禁止模型编造来源；静态 URI 排除列表暂时保留、后续考虑动态生成；Preferences 与 Resources 仍参与召回并观察实际质量；历史低质量记忆保留但排除指定类别自动召回；OpenViking 升级覆盖兼容补丁纳入升级回归检查。
- timeline after stimulus:
  - assistant/message step 1: The user asks: "目前 OpenViking 自定义话题记忆架构有哪些已知限制？" (What are the known limitations of the current OpenViking custom topic-memory architecture?)

I should read the relevant memory files in OpenViking to 
  - tool/call step 1: {"description":"Load OpenViking memory skill","code":"const s = await tools.skill({ name: \"openviking-memory\" });\nconsole.log(s.content.slice(0, 6000));"}
  - tool/result step 1: # OpenViking Memory

OpenViking stores three kinds of durable context — memories (facts, preferences,
decisions), resources (imported documents, sites, repos), and skills — and
serves them back across
  - assistant/message step 2: Now read the relevant memory files: topic-memory-schema.md, memory-type-ownership.md, memory-extraction-isolation-test.md, memory-reflex-plugin.md maybe. The question is about "自定义话题记忆架构" (custom topi
  - tool/call step 2: {"code":"const uris = [\n  \"viking://user/admin/memories/topics/openviking/topic-memory-schema.md\",\n  \"viking://user/admin/memories/topics/openviking/memory
  - tool/result step 2: === viking://user/admin/memories/topics/openviking/topic-memory-schema.md ===
# OpenViking 按话题记忆提取 Schema（topics）
Project: openviking

话题边界：OpenViking 自定义 `topics` 记忆类型的 Schema 设计、动态话题发现规则、证据分级约束，以及基于
  - assistant/message step 3: Now I have a good picture. The user asks specifically: "目前 OpenViking 自定义话题记忆架构有哪些已知限制？" — note that this is literally the Validation A example question from F036 ("验证 A 在 Windows DSH Desktop 新建会话询问已有
  - tool/call step 3: {"code":"const [ls, r] = await Promise.all([\n  tools.mcp__openviking__list({ uri: \"viking://user/admin/memories/topics/openviking\", limit: 100 }),\n  tools.m
