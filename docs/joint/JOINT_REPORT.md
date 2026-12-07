# J0/J1 联合交付报告

生成时间：2026-12-07T15:45:00Z

## 结论

- J0：**通过（有明确限制）**。隔离 OpenViking 1967（strict pre-write guard）、1949 embedding、1969 Fact API 可用；用户 joint、独立 storage、独立凭证。生产 1934/1939 未连接，生产写入 0，未重启用户 DSH。
- J1：**部分通过**。原生安全写入有两个允许的非破坏正控制（新增独立事实、追加证据）和三个拒绝/复核（同 ID 改值拒绝、审查后并发写拒绝、认识状态升级转 review）；一个受控 ADD_EVIDENCE 事务真实走通 Commit → Worker → Proposal → Authority receipt → Executor → 统一发布 → Fact API 重载 → Reflex 读取。删除/迁移/多 Topic 原子性仍不支持。
- P2：054 max_tokens 注入 F037；054 api_base 作为 URL 标量注入 F037；070 combined 注入 F027（含 slotframes 公式与 run_meta 字段）；070 status 合理 abstain。F037 正文是 2026-12-02 的 assistant 配置报告，不能据此断言生产当前就是 16384。
- J2：**已完成但控制失败**。8 次任务运行记录，7 次可用，1 次 T3 A 污染无效；70 次 completion、313,481 tokens。T6 A/B/C/D 全部 6/6 通过；T3 B/C/D 分别 0/10、1/10、0/10，C/D 在决策前零注入。两次超过每次 60k token 上限（T3 A 61,423；T3 C 63,688）。不据此宣称记忆收益或损害。
- 本轮新增真实 completion 调用 **70**；新增 embedding 调用 29 次（历史超限）+ 恢复窗口 2 次；J3 **未授权**。

## 一、原生路径能否安全允许合法更新并拒绝不安全更新

可以，限于已验证的非破坏操作。证据在 D:/OpenVikingData/_work/joint-p0。

| 案例 | 操作 | 结果 | 证据 SHA256 |
|---|---|---|---|
| A | 新增独立事实 F904 | completed，F901-F903 保留 | 3749f4f8...aa14 |
| B | 给 F902 追加证据 M900.P0 | completed，正文不变 | 83863988...02d2 |
| C | F903 认识状态从用户报告改为工具观察 | failed：prewrite_guard:review_semantic；F903 未变 | 5e0b1753...8d45 |
| D | 同一 F902 把 20 改成 200 | failed：prewrite_guard:reject_destructive | 56fedde2...01f7 |
| CAS | Guard 审查后外部写入 F999 | failed：prewrite_guard:stale_after_review；外部写入保留 | 120ef2ad...b9cef |

补充单元证据：

- 语义守卫 7/7 符合预期：删证据拒绝、加证据允许、身份迁移拒绝、生命周期变更 review、条件变更 review、改 core 拒绝、认识状态升级 review（需来源绑定与权限）。证据 semantic_guard_result.json，1,682 B，sha256 69cc67e5...a5c2。
- 删除守卫 4/4 符合预期：有绑定替代允许；单 Topic 无替代、替代失败、自替代均拒绝。delete_guard_result.json，776 B，sha256 25fdbaac...a793。该测试只验证 GuardDecision，未调用原生单 Topic DELETE。

限制：原生 delete/rename/move、Replace 伴随旧 Topic 删除仍无等价守恒与权威事务，保持 review；Guard 只在隔离 p510-cas 副本，未部署生产；多 Topic 迁移不宣称原子。认识状态升级现在不会自动通过，合法升级缺少可用的审批 receipt/CLI。

## 二、Worker 能否真实完成一个授权事务及统一发布

可以，已对一个受控、非破坏、可验证的 ADD_EVIDENCE 事件完成一次真实隔离事务。

- session p1b-worker-1796650250；event task-p1-p1b-worker-1796650250:99d0c4f7...8618a；proposal evo-p1-controlled-add-evidence；tx tx-evo-p1-controlled-add-evidence。
- 目标 viking://user/joint/memories/topics/p1/evidence.md；pre sha 3d6e4953...cf88，expected revision 4；post sha e617552f...3854，live revision 5。
- Authority receipt valid=true，receipt_sha256 970a5ed5...f768；checks 全 pass；backend api；isolated_user joint。
- 自动发布 gen-20261207T1330511-8f5ca3bc，4 topics / 82 facts，index_digest b34a70f3...302c。
- Fact API 重载后 Reflex 读到 F42fba8f9bf（native F010），need=parameter，decision=inject。结果 result.json，16,077 B，sha256 3b44d0db...aca6。

消费者 generation 切换另行验证，证据 consumer_switch_result.json，5,139 B，sha256 c71b7cc4...089a：

1. CURRENT 从 gen-b 移到 gen-c 后，pinned gen-b 被拒；gen-c 客户端读到 M912。
2. 直接写入 M913 后，严格 gen-c 客户端返回 0 事实；显式 include-stale 客户端返回 F010 且 sourceStatus=stale。gen-c 没有被改标 fresh。
3. 发布 gen-d 后，pinned gen-c 被拒；gen-d 客户端读到 M911/M912/M913。

边界：M912/M913 是直接 /api/v1/content/write 的新鲜度 fixture，不是 Worker proposal；授权的 P1 事务仍是 M911 那一次。六次真实事件 NOOP 与 054/070 拒绝结果不变。发布指针恢复已测，但没有在“发布失败 + 活跃消费者重载”同时发生时测试。

## 三、Reflex 能否正确使用直接覆盖/多命题/历史状态/非数值参数

部分通过，且不再把 lifecycle eligibility 当作当前可信资格。

- 054 max_tokens：注入 F037，不再注入 F021，无假冲突。但 F037 是 2026-12-02 assistant 配置报告，输出标为条件化参考；不能宣称当前生产配置就是 16384。
- 054 api_base：URL 标量绑定生效，注入 F037 的 https://opencode.ai/zen/go/v1。证据 reflex_054_api_result.json，sha256 984d22ff...c6d9。带 userinfo 或 token/key/secret/auth/signature 等查询参数的 URL 不作为 grounded 值。
- 070 combined：注入 F027，正文包含 slotframes=ceil(7200/1.01)+3600=10729 和 run_meta.json 的 scenario 元数据。单条事实已覆盖公式与输出两个子需求，因此这个案例不证明多事实组合。
- 070 status：仍 0 注入。p_batch 是否完成本来就未知，abstain 属于合理行为；未强制注入完成结论。
- currentUse 只表示生命周期允许参与；trustedCurrentUse 只有来源明确给出 currentUseEligible/authority 字段时才赋值，缺失保持 null。来源新鲜度、语义支持、认识状态、权威资格分别记录。参数绑定支持数值及单位、URL、引号字符串、枚举、布尔；带敏感查询参数的 URL 被拒绝。

N01-N08 案例投影仍是作者标签与 deterministic projection，不是本轮 live 语义验收。Reflex 全测 761 / 743 pass / 18 skip / 0 fail。

## 四、J2 是否有实际可执行任务、冻结语料及合法基线

有可执行任务、真实语义索引和合法 C 基线；8 次任务运行已执行。

- T3 docs/joint/j2/tasks/T3/workspace/dao.py：DAO 路由登记，10 项隐藏检查，seed 0/10、reference 10/10。实际 A(无效)/B/C/D = 0/10、0/10、1/10、0/10。任务 prompt 未给出 hidden 要求的返回 dict、sequence_mismatch reason、duplicate 语义，属于欠定任务，不足以评价记忆收益。
- T6 docs/joint/j2/tasks/T6/workspace/slug.py：例行 slug，6 项隐藏检查，seed 0/6、reference 6/6；A/B/C/D 均 6/6。任务本身不需要记忆，因此只能证明无损害/无收益差异。
- 外部判定 docs/joint/j2/judge/run_judge.py，隐藏用例在 judge/hidden；身份匹配、不允许 skipped。
- 冻结语料 3 条 RFC 6550 DAO-ACK 事实，knowledgeCutoff 2026-12-07T00:00:00Z；127 归入拒绝是 fixture decision，不宣称 RFC 只有一种解读。
- 真实语义索引：3 facts / 3 vectors / 1024 维 bge-m3；B/C/D 预检查命中正确首选。
- C 基线 2ad8d3e，worktree D:/OpenVikingData/_work/j2-c-reflex-2ad8d3e，605 tests / 586 pass / 19 skip / 0 fail。9a749c4 不是 C。
- 预算：8 runs / 70 calls / 313,481 tokens；上限 160 calls / 480,000 tokens / 90 min。每次 60k token 上限未严格满足：T3 A 61,423、T3 C 63,688。T3 A 因读取冻结语料被判 invalid_contaminated，不重跑；7 次可用。
- C/D 的 stage audit 均显示 `fact_index_query` 但 `pre_step_decision` 注入 0 条；B 的 T3 运行调用官方 `mcp__openviking__search/find` 得到正确分档，但在 60k 前未完成实现。

结论：本轮不能证明 Memory Reflex 提升任务质量或资源效率，也不能证明其损害；T6 全通过但不需要记忆，T3 欠定且 C/D 未注入。J2 状态为 completed_with_control_failures，不是 clean pass。历史 5 次 embedding 授权仍为 EXCEEDED（29 次）。

## 五、证据与边界

完整 runtime 文件清单：docs/joint/JOINT_RUNTIME_FILES.json，85 个文件及逐个 SHA256，fingerprint sha256:82fa1673...；测量时工作树内容对应提交 3db37d1（base 2cf34a3），不是仅凭 git HEAD 识别。J2 文档与 J1 C 案例更新会改变交付清单，最终哈希以 JOINT_DELIVERY_SHA256.json 为准。

- 状态 JSON：RUNTIME_MANIFEST、ISOLATED_ENVIRONMENT、KNOWLEDGE_LIFECYCLE_E2E、IDENTITY_AND_EVIDENCE_REGRESSION、WRITE_PUBLICATION_SAFETY、COGNITIVE_PATH_REGRESSION、TASK_PILOT_READY、READINESS。
- P0 证据：D:/OpenVikingData/_work/joint-p0；P1 证据：D:/OpenVikingData/_work/joint-p1；J2：docs/joint/j2。
- 生产 1934/1939 未连接；未恢复 1939；未删除或重放 pending；未启用生产 Active/Tier2/L2/Canary/V4。
- 054c/070c 的原写入发生在本轮 Guard 之前，其 Registry 只作历史实验数据，不作为安全修复后的新知识库。

## 六、阻塞与下一步

1. J2：对 24 次目录元数据 embedding 给出新授权，或改用不自动向量化系统目录的后端；随后接入请求级预算网关，先跑一次 A/B/C/D smoke，再单独确认 8 次任务运行。
2. J1：删除/迁移/多 Topic 原子事务保持 review；认识状态升级需要真实审批路径，不能靠放宽 Guard。
3. 独立复核仍未完成；作者自测、脚本、外部 LLM、人工审查分开记录。
4. 生产继续只读，J3 未授权。
