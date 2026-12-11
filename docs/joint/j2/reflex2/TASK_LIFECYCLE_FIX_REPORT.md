# Reflex 2.0 任务生命周期缺陷修复报告

基线 8bf802b；本轮只修复真实桌面 Session 暴露的任务理解、任务生命周期、Need 去重与面板缺陷，未执行真实任务 A–D，未启用 L2，未消耗 P13 两次运行授权。

## 1. 真实 Session 证据（修复前）

真实 Session：session-d41b064f-e52a-4ed4-b864-cad78fd69f4f。审计文件：D:/OpenVikingData/_work/reflex-shadow-window/audit/decisions.jsonl。

同一用户消息（2026-12-11T02:26:53.890Z）在 18ms 内生成四个 Need：

| Need | 规则 | 类型 | blocking | 问题 |
|---|---|---|---|---|
| need-19f2cdbd… | R2 | constraint / condition | true | 接受本轮有限工程修复。；在不通读整份文档的前提下，回答 Hi2821 … |
| need-9b7762b4… | R12 | counterevidence / counterexample | false | 与上行完全相同 |
| need-48b97963… | R7 | knowledge / condition | false | 与上行完全相同 |
| need-caf2830d… | R15 | knowledge / definition | true | 使用真实 DSH headless + Mock Provider + 可查询的隔离冻结知识库。 |

R15 的 focus 是“这是本轮启动真实任务之前的必要条件。”，即用户裁决/指令片段被当成技术实体。

关键事实：
- 四个 Need 在 265 次 runtime_injection_decision 中持续出现；整个审计没有 need_closed、task_boundary、reflex2_task_model_user 记录。
- 2026-12-11T06:46:30Z 用户提交新的缺陷修复任务书时，四个旧 Need 仍然 open；06:46:56Z 仍原样出现。
- 持久化快照 2fabb41224d3ba91225bebbc.json 的 reflex2 为空，taskModel 为 null；运行中状态只在内存，面板显示的是这份内存状态。
- 安装包是 C:/Users/LYM/.dsh/profiles/desktop/node_modules/dsh-memory-reflex，junction 指向本仓库；不是旧包问题。

## 2. 根因

1. 真实配置没有 reflex2 块，reflex2.enabled 默认 false；onAgentCreated 只在 reflex2.enabled 时创建 SessionTaskModel/RollingCandidatePool，observeTaskModelUser/boundary 又被 reflex2On() 门控。结果：Need 仍由 detector 生成，但任务模型、taskGeneration、任务边界和 Need 生命周期全部不存在。这是主因，不只是 Shadow/OFF。
2. mode === off 在任务维护之前 early return；Shadow 虽继续执行，但没有任务模型可维护。
3. extractTaskFrame 把“接受本轮有限工程修复”当成 goal 的一部分，并把任务书末端的实验问题拼进同一个 question；R2/R7/R12 对同一整段文本各生成一个 Need。
4. SessionTaskModel 只靠词面 overlap + 固定 NEW_TASK/CORRECTION 词；长任务书与旧任务共享项目词，被判 continue/uncertain；没有完成事件、用户验收和 taskGeneration 推进。
5. Need 去重只看 decisionId/needKey，不看 question 语义；不同规则天然被视为不同知识需求。
6. 任务切换时 RollingCandidatePool.reset 清空整个池；旧异步 Recall 结果没有 taskGeneration 守卫。
7. 面板只列 open Need，没有任务头、taskGeneration、stale 旧 Need 与历史折叠，旧 Need 看起来仍当前有效。

运行时错误与 UI 错误都要修：旧 Need 确实在内存中 open 并占用槽位，面板只是如实显示；但面板缺少任务/代际/历史区分，放大了误判。

## 3. 最小源码修复

| 文件 | 修复 |
|---|---|
| core/need/task-frame.mjs | 新增长任务书 section parser：区分背景、裁决、当前任务、约束、验收、后续任务；只对当前任务段做检测；R15 只接受技术性 focus，拒绝“这是本轮…必要条件”等指令片段；预算/上限计入约束而不是知识缺口。 |
| core/session/task-model.mjs | 增加 taskStatus/taskHistory/pendingTasks/completionClaim；接受+新任务书推进 taskGeneration；完成报告需有 commit/测试/推送证据，用户接受后才 completed；长任务书不再被尾部“不是…”误判 correction。 |
| core/runtime/app.mjs | TaskModel 无条件创建；新增 maintainTaskLifecycle，在 off/shadow 的检索门之前运行；任务边界关闭所有旧代际 open Need（expired/task_closed，不伪造 satisfied），释放 candidates、取消 recall、清理保护；安装后旧快照 Need 全部 restored_stale。 |
| core/need/detector.mjs | 同一 taskGeneration + focus + 高相似 question 的 knowledge/constraint/counterevidence Need 合并为一个，保留 evidenceKinds/mergedRules；recovery/compound parent 与 R1-sub 不合并；任务书 R2 不生成 constraint Need；R15 指令片段拒绝。 |
| core/session/candidate-pool.mjs | 新增 rebaseTask：不清空池；旧代际清除 protected/taskProtected，重算 relevance，只过期不再相关项；保留历史与 taskGeneration。 |
| core/runtime/recall.mjs | 新增 cancelNeed；旧 Need 召回可单独取消。 |
| core/runtime/app.mjs (ingest) | 旧代际/已关闭 Need 的异步召回结果记 recall_stale_dropped 并丢弃。 |
| client/index.js | 面板增加当前任务头（目标/状态/taskGeneration/子任务/待执行/完成历史折叠）、当前有效 Need 按代际过滤、stale 旧 Need 显式区、关闭历史折叠；每条 Need 显示 taskGeneration/rule/evidenceKinds。 |

## 4. 修复前后对比

证据：docs/joint/j2/reflex2/LIFECYCLE_REPLAY.json（隔离回放，不调用模型、不访问生产）。

| 场景 | 修复前（真实审计） | 修复后（回放） |
|---|---|---|
| 同一长任务书 | 4 个 Need：R2/R12/R7 同问题 + R15 指令片段 | 真实四 Need 模式生成 0 个当前 Need；最多 1 个技术问题 Need |
| 任务书问题 | “接受本轮…；在不通读…”整段拼接 | 只取当前任务段的问题 |
| 任务切换 | 无 taskGeneration、无边界、旧 Need 永 open | 旧 Need expired/task_closed；taskGeneration 0→1 |
| 旧资源 | 旧 Need 占槽位，候选池不释放 | candidates 删除、recall 取消、保护清除 |
| 候选池 | reset 全清 | 相关候选保留并重算 relevance；无关项 expired |
| 连续 10 个任务 | 一直维护第一个任务 Need | taskGeneration 9、history 9、旧 open Need 0 |

## 5. 零调用回归

新增 test/unit/task-lifecycle-product.test.mjs，12 项：A 长任务书无重复 Need；B 预算/约束不是知识缺口；C 后续实验不抢占当前 blocking；D 追加子目标不改代际；E/F 完成+新阶段关闭旧 Need 并释放槽位；G 旧候选按新任务重评；H 旧异步召回不污染；I 任务切换不重复注入可见知识；J OFF 仍维护生命周期；K 恢复快照不复活旧 Need；L 真实四 Need 模式；M 连续十个任务。

全量：npm test = 853 tests，834 pass，0 fail，19 skipped。

## 6. 面板

截图：docs/joint/j2/reflex2/panel/lifecycle-panel-crop.png（隔离面板夹具，数据来自本轮回放，不是生产桌面截图）。

面板现在显示：当前任务 active、taskGeneration 1、待执行任务、当前有效 Need（task gen 1）、已关闭 Need 历史折叠；旧的 open Need 会进入 stale 区而不是被隐藏。

## 7. 边界与未完成

- 未重启桌面 DSH；运行中的旧进程仍持有修复前的内存状态，代码修复需下次加载生效。面板截图为隔离夹具回放。
- 0 次真实 completion / embedding；未访问 Memory OS 写入、pending、autoCapture、Commit、Worker；未改生产 Active 权限；未按进程名停 Harness。
- 218 次 abstain 已完成只读统计（见 ABSTAIN_218_ANALYSIS.md）：218 行 = 32 个 Need × 9 step 的重复评估，788 个唯一 need-candidate 对；F124 64 次（36 entity_mismatch、28 low_relevance）、F215 8 次 low_relevance、F023 89 次 low_relevance。L2 联合语义判断与真实任务 A–D 仍未执行，是下一阶段。
- P13 两次真实运行已消耗且 NOT_EVALUABLE；本轮改变了 runtime，若未来重跑，两臂必须重新冻结相同 runtime 配置后再申请授权。

## 8. 结论

真实缺陷的主因是任务模型/生命周期被 reflex2.enabled 默认关闭，叠加任务书整段解析、规则重复与无代际关闭。修复后，同一 Session 连续十个任务不再维护第一个任务的 Need；旧 Need 以 expired/task_closed 关闭并释放槽位，候选池按新任务重评而不是清空。
