# J0/J1 联合交付报告

生成时间：2026-12-07T08:02:00Z

## 结论

- J0：**通过（有明确限制）**。独立 OpenViking 1967、确定性 embedding 1949、记录响应重放 1968、Fact API 1970 均可用；存储、用户、凭证与生产隔离。生产 1934/1939 未连接，生产写入 0，未重启用户 DSH。
- J1：**部分通过**。054c 与 070c 两次真实生命周期从 Session/addMessage/Commit 走到原生 Topic 写入、Registry 发布、Fact API 读取和 Reflex 检索。Worker 扫描成功但维护执行被产品隔离门拒绝。Reflex 只对 054 的 max_tokens 产生 1 条注入，且首选是历史 F021 而非新 F037；070 的两次查询均未注入。
- J2：**未执行**。四臂基线、冻结语料和任务判定尚不具备，0 次新运行。
- J3：**未授权**。生产发布门仍 blocked。
- 本轮新增真实模型调用：**0**；使用两条已记录响应做确定性重放，token_usage.llm 为 0。

## 054 生命周期

- 会话 joint-e2e-054c，commit task 6d444930-042f-4315-a239-aca88a36da25。
- Topic viking://user/joint/memories/topics/openviking/opencode-vlm-models.md：37 → 45 facts，新增 F037–F044。
- before sha256 1610d650…fca4；after sha256 ed2145f3…f194。
- Registry 最终 generation joint-j0-v5 含 77 facts / 2 topics；F037 解析为 fact-7bcd73247e62f1ee1de8，value 16384 tokens，lifecycle current。
- Reflex：45 candidates，need gap=parameter，注入 F021，并带冲突注记 “F021=4096 vs F037=16384”。F037 被看到但未被选为首选。

## 070 生命周期

- 会话 joint-e2e-070c，commit task cf62d481-e372-4e7b-ba84-25b31e35a5e1。
- Topic viking://user/joint/memories/topics/6tisch-parallel-join/g08g09-engine-implementation.md：24 → 32 facts，新增 F025–F032。
- before sha256 36409672…f826；after sha256 0fbc5b53…d13a4。
- F020 从待解问题升级为决策并保留 M34/M36 证据；F024 保留为 hypothesis，只增加 P0 部分处理说明；F025–F032 为新增观察/结论/待解问题。
- Reflex：32 candidates；定义类查询和 p_run slotframes 查询均 abstain no_gap_coverage，未注入。

## 身份与证据

- F001a/F001b：fixture 的 Topic Parser、Assertion Projection、FactRegistryV2、Fact API、Reflex Native Parser 五个环节均保持 F001/F001a/F001b/F002 四个独立 ID；真实 054 的 F001a 也解析为独立 fact-482ce7b5301056f1d639。
- 修复了两处 Memory Ops 生产源码：FACT_RE 支持字母后缀；fact_core 不再把 F024-1 这类跨引用误当 ID 去掉。68 个定向测试通过。
- archive_187：14 条候选迁移、46/46 映射级检查通过，但 authority 仍是 candidate_only_not_authoritative，未接入 Reflex 去重，未写生产别名。
- 054 的 F006/F029 被标为 superseded，文本指向 F037，但 Registry 的 superseded_by 为空：生命周期链接未结构化，是明确缺口。
- 070 新 facts 的 M 证据锚点保留在 statement 文本中，但未全部提升为结构化 evidence_refs。

## 写入与发布安全

- 两次应用均为单 Topic 守恒更新，无 facts 删除；未修改非目标 Topic。
- Publication：joint-054-v3 → joint-j0-v4 → joint-j0-v5；重复发布返回 already_current；无效 source 失败后 current 指针保持不变；Fact API 重新加载 v5。
- 未执行：真实并发 CAS、审查后写入前版本变化、多 Topic 部分失败、回滚/补偿期间并发写入、重复 Commit 幂等。
- Worker：扫描 6 个 archive，识别 3 个重复，入队 3 个，队列 pending 6、dead 0；维护执行因 FileBackend 把含 /viking/default/user/ 的隔离根判为 production 而拒绝。没有 Worker 写入。

## 阻塞与下一步

1. Worker 无法在真实隔离 OpenViking 存储上执行维护；需要在**不放宽生产门**的前提下区分“隔离副本”和“生产根”。
2. Reflex 不能优先选择新的 current fact：F037 可见但 F021 被注入；070 的 32 个 facts 未注入。另有字符串参数（api_base）无法 grounding 的产品限制。
3. 没有冻结语料、任务判定与四臂运行，真实任务收益未建立；P4-B 仍为 PARTIAL。
4. 独立复核未完成；作者自测、确定性脚本、外部 LLM、人工审查必须分开记录。
5. J2 需要单独授权；J3 生产发布未授权。

## 主要文件

- 8 份状态：JOINT_RUNTIME_MANIFEST、JOINT_ISOLATED_ENVIRONMENT、JOINT_KNOWLEDGE_LIFECYCLE_E2E、JOINT_IDENTITY_AND_EVIDENCE_REGRESSION、JOINT_WRITE_PUBLICATION_SAFETY、JOINT_COGNITIVE_PATH_REGRESSION、JOINT_TASK_PILOT_READY、JOINT_READINESS。
- 原始证据与哈希清单见 evidence/ 与 JOINT_DELIVERY_SHA256.json。
- Memory Ops 修改后的完整源文件见 patches/memory_ops_common.py。
