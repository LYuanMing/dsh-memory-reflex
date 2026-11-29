# memory_ops → dsh-memory-reflex 合并交接

- 生成时间：2026-11-29 15:30 +08:00
- 交接对象：接手 `dsh-memory-reflex` 的工程/Agent
- 文档状态：`HANDOFF`，不是 Phase 5.11 验收报告，也不替代最终 Deployment Manifest
- 交接依据：本机只读运行态检查、仓库文件检查、既有 Phase 5.10/5.11 证据
- 生产写入：本文件生成过程中未修改生产记忆、未重启任何服务、未改 Schema/Policy/DSH 官方插件

---

## 0. 一句话结论

**不要把 memory_ops 的 Python 引擎整体重写成 Node，也不要把 reflex 里尚未提交的 FactRegistry/FactIndex 直接当成生产权威。**

可执行的合并方式是**边界合并**：

1. `dsh-memory-reflex` 继续做 DSH 插件，接管**服务生命周期、认知需求检测、事实选择、上下文注入、预算**；
2. `memory_ops` 继续做 Python 记忆演进层，提供**只读 Fact Registry / Fact API / 审计 / 整合 / 纠正 / 事务执行**；
3. `OpenViking` 继续做**唯一记忆主存储和原生检索**；
4. 三者通过 HTTP 契约和进程边界连接，不复制一套新的记忆库，不让 reflex 获得生产写权限。

合并的第一优先级不是搬代码，而是**恢复并验证三服务（1934/1939/worker）的可控生命周期**；当前两服务已死，24h 观察窗口已中断，必须先处理。

---

## 1. 当前可复现实测快照（2026-11-29 15:30 +08）

| 组件 | 当前状态 | 证据/说明 |
| --- | --- | --- |
| OpenViking 1934 | **UP** | `GET /ready` 200；agfs / vectordb / api_key_manager / embedding 均 ok；本机 PID 10800，14:08 启动 |
| CAS 写入保护 | **observe 生效** | `GET /api/v1/admin/accounts/default/users/admin/memory-lifecycle` 200，`mode=observe, enforced=false, requires_token=false, topic_count=362` |
| Recall Proxy 1939 | **DOWN** | `GET http://127.0.0.1:1939/healthz` → ECONNREFUSED；无监听进程 |
| Shadow Worker | **DOWN** | PID 4460 已不存在；`_work/p59-shadow/logs/shadow.log` 最后一条 14:05:49 cycle 4210；`status.json` 仍写 `state=running`，是陈旧状态 |
| DSH 官方插件通道 | **高风险** | `C:/Users/LYM/.openviking/ovcli.conf` 的 url 仍为 `http://127.0.0.1:1939`；该通道承载 capture / commit / MCP。proxy 已死，真实 capture/commit 是否全部失败尚未验证，但不应假设正常 |
| Fact API 1940 | **未部署** | 代码与契约已存在；live 只读验证 32/32 通过；当前无监听、无生产 key |
| reflex 插件 | **shadow 已加载** | desktop profile `cordis.patch.yml` 中有 `dsh-memory-reflex`，`mode: shadow`，scope `openviking`，baseUrl 1934 |
| reflex release check | **BLOCKED** | `node tools/release-check.mjs` → `{"ok":false,"blocked":["shadow-window","human-review","coverage-quality"]}` |

### 1.1 当前生产记忆与 Registry

| 项 | 数值 |
| --- | --- |
| 生产 `memories` 下 Markdown 总数 | 384 |
| 其中 topics Markdown | **349**，分布在 8 个项目目录 |
| preferences 子目录项 | 3 |
| live Registry V2 | **332 topics / 9,409 facts**，generated_at `2026-11-28T20:25:21.846918Z` |
| Worker Registry | **333 topics / 9,442 facts**，generated_at `2026-11-29T06:05:46Z`（Worker 死后不再更新） |

**关键缺口：live Registry 比生产 topics 少 17 个文件。** Fact API 的 `source_status` 只能发现“已索引 Topic 的源文件变 stale”，无法发现自己根本没索引的新 Topic；如果现在直接上线，会静默漏掉新 Topic。任何 Fact API/Registry 合并前必须先做一次从权威 Topic 的全量重建。

### 1.2 为什么当前状态不能直接进入合并验收

1. **Proxy 死了，DSH 官方 capture/commit/MCP 通道可能在失败。** 没有 proxy，就无法验证“真实 Session Commit → memory_diff → Worker/Registry”的闭环。
2. **Worker 死了，24h 只读观察窗口不是完成，而是中断。** `status.json` 的 `state=running` 会误导简单健康检查；必须校验 PID、`updated_at` 新鲜度和端口/进程身份。
3. **live Registry 落后 17 个 Topic。** Fact API 现在上线会漏数据。
4. **reflex 当前只允许单项目 scope。** 生产有 8 个项目目录；配置校验硬性要求 `viking://user/<space>/memories/topics/<project>/`，不扩多项目就无法覆盖全部 Topic。
5. **reflex 新增事实模块未提交、未接线。** `core/facts/registry.mjs`、`core/retrieval/fact-index.mjs` 等仍是工作树中的实验代码，不能当作稳定能力合并。

---

## 2. 目标架构：三个平面，一个主存储

```text
DSH 运行时
  ├─ 官方 @openviking/dsh-memory-plugin 0.5.42
  │    └─ capture / commit / MCP → 当前 1939（过渡层）→ 1934
  │
  └─ dsh-memory-reflex（Node 插件）
       ├─ 认知需求检测 / 预测预取
       ├─ 候选检索：OpenViking 原生 find/read（1934）
       ├─ 事实级选择：Fact API 1940（只读派生索引）
       ├─ 条件/证据/stale 门禁
       ├─ 上下文注入 + 统一 token 预算
       └─ 服务生命周期 supervisor（1934 → 1939 → worker）

OpenViking 1934
  └─ Topic Markdown = 唯一权威知识存储；原生检索；CAS 写入保护

memory_ops（Python，生产只读）
  ├─ Fact Registry V2 → Fact API 1940（只读投影）
  ├─ 一致性审计 / 整合 / 纠正 / 事务执行器（隔离环境）
  └─ Event Worker / Shadow Worker（proposal-only）
```

### 2.1 不变边界

- 不修改 DSH 官方插件源码；不改 DSH checkout。
- 不修改 OpenViking Schema、Memory Policy、quota、scoreThreshold、检索引擎。
- 不把生产记忆迁移到第二种存储。
- 不让 reflex 直接写 Topic 正文；生产写入口只应是 OpenViking 受 CAS 保护的 API。
- 生产 Executor、Admin Strict、Canary 自动写、Baseline V4 均未授权，不因“合并”而自动开放。
- 不新增独立记忆 Agent。

### 2.2 职责矩阵

| 能力 | 归属 | 说明 |
| --- | --- | --- |
| 提取 / Topic 形成 / 存储 / 原生检索 / CAS | OpenViking | Topic 正文是权威；Registry 和 Fact API 都是派生 |
| capture / commit / MCP 客户端 | DSH 官方插件 | 不能改；当前经 1939 过渡层 |
| 需求检测 / 主动召回 / 事实选择 / 注入 / 预算 | reflex | 唯一 DSH 注入裁决点 |
| Fact Registry / 审计 / 整合 / 纠正 / 事务执行 / Worker | memory_ops | Python 服务；生产默认只读；执行器隔离 |
| 服务生命周期 / 健康 / 启动顺序 / 重启 | reflex（待实现） | 不依赖 Agent 每次手跑脚本；不能用 AtLogOn 冒充 Boot |
| 生产 Canary 执行 | 未授权 | 只能准备，不能自动执行 |

---

## 3. 可合并的接口契约

### 3.1 Fact API（memory_ops 提供，reflex 消费）

- 契约：`D:/OpenVikingData/memory_ops/docs/FACT_API_CONTRACT.md`，`fact-api-v1`
- 默认：`127.0.0.1:1940`，仅 GET；生产必须 `X-API-Key` + `allowed_topic_prefixes`
- 端点：`/v1/health`、`/v1/facts/{fact_uid}`、`/v1/facts/resolve`、`/v1/facts`、`/v1/topics`
- 关键字段：
  - `fact_uid`：`fact- + sha256(topic_uri + "|" + local_fact_id)[:20]`，跨 Topic 稳定
  - `topic_uri`、`local_fact_id`、`statement`
  - `conditions`、`evidence_level`、`lifecycle_status`
  - `source_revision {uri, sha256, version}`
  - `evidence_refs`、`supersedes/superseded_by`
  - `source_status: fresh | stale | unknown`
- 默认只返回 `current` 且非 stale；历史/假设必须显式查询。
- **reflex 使用规则**：
  1. 注入前必须要求 `source_status=fresh`；stale 不得作为当前事实注入。
  2. 用 `fact_uid` 建立本地映射；用 `source_revision.sha256` 做失效键；不能只用 `F###`。
  3. Fact API 是**候选增强**，不是唯一权威。Stage-1 Topic 检索仍走 OpenViking；Fact API 缺失或异常时回退原生 read/find，不阻断 DSH。
  4. 不在 reflex 内持久化第二份 Fact Registry；允许做内存/临时缓存，缓存键必须含 `source_revision.sha256`。
  5. 注入内容保留 `fact_uid`、`topic_uri`、条件、证据等级；不得把 hypothesis 当 current。

### 3.2 OpenViking 原生接口

- 1934，`/api/v1/search/find`、`/api/v1/search/search`、`/api/v1/content/read`、`/api/v1/content/list`
- 认证：reflex 从 `~/.openviking/ovcli.conf` 读取，不写 YAML；官方插件仍经 1939。
- 作用域：reflex 需要对 Topic URI 再做 scope 校验；当前单项目 scope 必须扩展为多项目（见 §5）。
- 旧类别排除仍由官方插件 `recallExcludeUris` 负责；reflex 自己的检索不能重新引入 events/entities/cases/experiences/trajectories/tools/skills。

### 3.3 Recall Proxy 1939（过渡兼容层）

- 它当前不是“召回优化层”，而是 **DSH 官方 capture/commit/MCP 的过渡代理**。
- 在以下验证完成前**不能移除**：
  - 官方插件直连 1934 的 capture/commit/MCP 全链路通过；
  - 或 reflex 生命周期能稳定托管 1939 且故障回退可验证。
- 生命周期要求：1934 ready → 启动 1939 → 校验 `/healthz` 的 `upstream.reachable=true` 和 registry pin；停止时杀整个进程树，不能只杀 pid 文件里的 redirector。
- 已知限制：没有优雅停止端点；运行进程内存中的 registry 可能与磁盘文件不一致；重启必须重新校验 registry facts/generated_at。

### 3.4 生命周期接口（reflex 待实现）

参考实现：`D:/OpenVikingData/service_manager/config/ov-services.prod.json`
和 `D:/OpenVikingData/dsh-memory-reflex/docs/handoff/phase5.11/PROXY_LIFECYCLE_HANDOFF.md`。

必须至少实现：

- `start/status/health/stop/restart`
- 启动顺序：openviking(1934) → recall_proxy(1939) → memory_worker
- 停止顺序：memory_worker → recall_proxy → openviking
- 防重复：按端口 + 进程命令行匹配；不能只看 pid 文件
- 依赖门禁：1934 不 ready 时不反复重启 1939
- 失败退避：5/10/30/60/120s，每小时上限 12 次；稳定 300s 重置
- Worker：`STOP_REQUEST` 优雅停止；`status.json` 必须同时校验 `pid`、`updated_at`（180s 新鲜度）和进程存在
- 日志/状态：PID、端口、health、运行模式、registry 版本、worker 队列、最近事件
- DSH 重启恢复：服务不能依赖当前 Agent 会话；若由 DSH 子进程拉起，必须验证 Job Object/进程树是否会把服务一起杀掉（2026-11-29 14:05 的事故就是旧 DSH/job 进程退出带走 proxy/worker 的证据）
- 不创建 Windows Service（当前非管理员不可行）；不宣称 Boot/pre-login 自启；AtLogOn 不等于 Boot

> 关键设计未决：生命周期 supervisor 放在 reflex 进程内，还是由 DSH 之外的 per-user Task Scheduler/launcher 拉起。若放在 reflex 内，必须解决“DSH 退出/重启会杀掉子进程”的问题（breakaway job、detached 进程或外部宿主），否则只是把当前事故重演一次。见 §8 D1。

---

## 4. 仓库合并方式

### 4.1 推荐：接口合并，不合并运行时

保持两个代码库：

- `D:/OpenVikingData/dsh-memory-reflex`：Node/Cordis 插件，负责 DSH 侧；
- `D:/OpenVikingData/memory_ops`：Python 记忆演进层，继续独立进程运行。

在 reflex 中新增最小的集成层：

```text
dsh-memory-reflex/
  core/integration/memory-ops/
    fact-api-client.mjs       # 只读 HTTP 客户端
    fact-cache.mjs            # 内存缓存，键含 source_revision.sha256
    capability-probe.mjs      # /v1/health + registry freshness
  core/lifecycle/
    service-defs.mjs          # 三服务定义（从 service_manager 配置派生）
    supervisor.mjs            # start/status/health/stop/restart
  test/integration/
    fact-api-contract.test.mjs
    lifecycle-supervisor.test.mjs
```

memory_ops 只新增/稳定：

- Fact API 服务与契约；
- 供 reflex 读取的 health/registry 元数据；
- 不增加“第二套 DSH 注入控制器”。

### 4.2 如果必须单仓库

先做 M0/M1/M2，再考虑 git subtree/submodule，不要在未冻结工作树上搬目录。建议布局：

```text
dsh-memory-reflex/
  packages/reflex/        # 现有 Node 插件
  services/memory_ops/    # Python 服务（subtree/submodule）
  services/recall_proxy/  # 过渡代理
  docs/handoff/
```

但运行路径 `D:/OpenVikingData/memory_ops`、`D:/OpenVikingData/recall_proxy` 已被服务配置、证据和 Worker 状态引用；**搬迁前必须保持兼容路径或建 junction**，否则会破坏所有既有证据与启动脚本。

### 4.3 分支与工作树纪律

当前 reflex 工作树是脏的：

- 已修改：`core/facts/parser.mjs`、`core/select/grounding.mjs`、`core/select/necessity.mjs`、`core/select/value.mjs`
- 未跟踪：`core/context/awareness.mjs`、`core/facts/assertion.mjs`、`core/facts/registry.mjs`、`core/retrieval/embedding.mjs`、`core/retrieval/fact-index.mjs`、`core/select/groups.mjs`、`docs/handoff/phase5.11/`、误生成的 `%SystemDrive%/...`
- HEAD：`0243878` “Diagnose retrieval loss at topic level”

合并动作必须从**干净提交**或单独分支开始。建议：

1. 先提交/暂存当前实验改动，记录 diff；
2. 从 `0243878` 开 `phase5.11-integration`；
3. 先加接口测试和 lifecycle 骨架，不带未验证的事实模块；
4. 未提交的 `FactRegistry/FactIndex` 只作为实验参考，不进入合并基线。

---

## 5. 多项目 scope：合并的硬阻塞

当前 reflex 配置：

```yaml
mode: shadow
scope:
  project: openviking
```

校验逻辑在 `core/config/schema.mjs:240-254`：

- `scope.scopeUri` 必须匹配 `viking://user/<space>/memories/topics/<project>/`
- `mode != off` 时必须有 project
- `scope.allowCrossProject` 存在，但没有真正放开单项目前缀

生产有 8 个项目目录（349 topics）。在扩展前，reflex 只能覆盖 `topics/openviking/`，其余项目的事实无法进入候选。

可选方案：

| 方案 | 优点 | 缺点 | 建议 |
| --- | --- | --- | --- |
| A. 每项目一个 reflex 实例 | 改动最小、scope 清晰 | 8 个实例、预算/去重/生命周期复杂 | 不推荐 |
| B. 根 scope + 项目列表 | 单实例覆盖全部 | 需要改 scope 校验/检索过滤/预算分区 | **推荐** |
| C. 按当前工作区动态映射项目 | 体验好 | 需要可靠 workspace→project 映射，当前不具备 | 后续 |

方案 B 最小设计：

- `scope.mode: single | multi-project`
- `scope.rootUri: viking://user/admin/memories/topics/`
- `scope.projects: [sparklink-eval, openviking, a-share, ...]` 或 `allowedProjects`
- 保持单项目默认行为不变；multi-project 需额外测试 scope 校验、预算分配、跨项目去重。
- 不要直接把 `scope.scopeUri` 改成 topics 根后绕过 `isWithinScope`；必须显式设计。

---

## 6. 分阶段合并计划

### M0 — 冻结与恢复，先让现场可观察

**目标**：让“当前到底有没有服务、有没有真实 Commit、Registry 新不新”可重复判断。

任务：

1. 记录 reflex 脏工作树 diff 并提交/暂存；清理误生成的 `%SystemDrive%` 目录。
2. 经用户授权恢复 1939 proxy 和 shadow worker；先校验 1934 ready，再 1939，再 worker。
3. 刷新 live Registry 到当前 349 topics（只读构建 + 校验 + 原子切换 + 重启 1939 加载）；不要用当前 332 的旧 registry 验收 Fact API。
4. 重新开始 24h 只读 Worker 窗口；旧窗口标记为中断，不算通过。
5. 只读核验：`ovcli.conf` URL、官方插件 capture/commit、MCP 是否恢复；不要凭“端口起来了”宣称闭环。

验收：

- 1934/1939/worker 三者 health/status 都有 PID + 端口 + 新鲜度；
- 一次真实 DSH Session Commit 产生 memory_diff，Worker 能消费；
- Registry 的 349 topics 与生产一致（至少 topic 集合一致）；
- 生产记忆正文零修改。

### M1 — reflex 接管生命周期

**目标**：DSH 重开/单服务崩溃后，服务由 reflex 或外部 per-user 宿主恢复，不靠 Agent 手跑脚本。

任务：

1. 从 `service_manager/config/ov-services.prod.json` 派生服务定义（端口、命令、健康、依赖、停止语义）。
2. 实现 supervisor：启动顺序、防重复、健康失败阈值、退避、稳定重置、手动停止标记、维护模式。
3. 解决 DSH 子进程 Job Object 杀进程问题；在 Windows 上用 detached/breakaway 或外部 Task Scheduler 宿主验证。
4. 提供 `status` JSON（PID、端口、health、模式、registry 版本、worker 队列、最近事件、last_error）。
5. 日志轮转；不要把 secret 写入日志。

验收：

- 隔离端口/隔离目录先测；再经授权在生产做单服务 kill/restart；
- 重复 start 被拒绝；stop 杀整个进程树；端口关闭；
- 1934 不健康时 1939 不被无限重启；
- DSH 重开一次，三服务恢复且没有重复进程；
- 生产记忆零写。

### M2 — Fact API 接入（先 shadow，不注入）

**目标**：reflex 能读 Fact API，但默认不影响现有 native 注入。

任务：

1. 部署 1940，key 文件最小权限；`allowed_topic_prefixes` 限定到 topics 根。
2. reflex 增加 `memoryOps.factApi` 配置：`enabled=false` 默认；`baseUrl`、`apiKeyFile`、`timeoutMs`、`requireFresh=true`。
3. 实现 `/v1/health` 探针、fact 查询、`source_revision` 缓存失效。
4. shadow 模式记录“如果启用 Fact API 会选哪些事实”，不注入。
5. Fact API 失败/超时/未部署 → 回退 native；不阻断 DSH。

验收：

- 契约测试：401/403/404/405、scope、stale、分页、大小限制；
- shadow 对比：native vs Fact API 的 fact hit、token、延迟；
- 至少 20 条真实查询（非同一查询多预算）；记录 Fact Hit、注入 token、回答正确率、额外延迟；
- 不产生新的生产写。

### M3 — 统一事实身份，禁止双权威

**目标**：memory_ops 的 Registry V2 是唯一派生索引；reflex 不持久化第二份。

任务：

1. 决定 reflex 未提交的 `FactRegistry/FactIndex` 去留：
   - 推荐：保留为**内存/临时缓存**或直接删除持久化路径；
   - 不把 `state/fact-index.json` 当生产权威；
   - 不在 reflex 内建独立 Fact Embedding DB（用户 m06216 明确“不引入独立 Fact Embedding DB”）。
2. 用 `fact_uid + source_revision.sha256` 作为跨系统身份；`F###` 只做 Topic 内定位。
3. 增加“source revision 变化 → 作废旧候选”的测试。
4. 如未来要本地索引，只能从 Fact API/Registry 重建，且标记 derived、可丢弃。

验收：

- 同一事实在 native 读、Fact API、reflex 缓存中的身份可对齐；
- 源 Topic 更新后，旧 revision 事实不会被注入；
- 不存在两套持久化 Registry 互相覆盖。

### M4 — 只读提案展示（可选，不执行）

**目标**：让整合/纠正结果可见，但 reflex 不执行生产修改。

任务：

1. 消费 memory_ops 的 proposal/report（只读）；
2. 在 shadow 审计中展示“重复/冲突/丢失/边界”候选；
3. 不接 Executor；不自动修改 Topic；
4. 生产 Executor 保持禁用。

验收：

- proposal 可读、可追踪到 Topic URI/事实/证据；
- reflex 不产生任何写请求；
- 不因展示提案而改变注入内容。

### M5 — 真实 DSH 验收与切换

**目标**：在真实 GUI 新会话中验证最终自动注入；不是只看 HTTP 200。

任务：

1. DSH 新会话，不用显式 MCP 调用，检查最终注入的 openviking-context；
2. 至少 20 个独立真实查询；覆盖短/长/大 Topic、跨项目、当前/历史、条件差异、stale 保护；
3. 记录：目标 Topic 命中、Fact Hit、注入 token、额外延迟、回答正确率、CDM（内容交付 miss）；
4. Fact API on/off、native fallback、proxy 停止时的行为；
5. 全部通过后再讨论 active；未通过保持 shadow。

验收门槛（合并验收，不是本次交接完成）：

- 生命周期：DSH 重开/单服务崩溃/重复启动/端口冲突全部可复现通过；
- Fact API：fresh 门禁 100%，stale 注入 0；
- 召回：目标 Topic/Fact 命中不低于当前 native 基线；不因事实层导致回答退化；
- 多项目 scope 覆盖 8 个项目；
- 生产记忆修改 0；release-check 的 shadow-window/human-review/coverage-quality 至少按计划推进；
- 回滚演练成功。

---

## 7. 验收证据与指标口径

合并期间至少保留以下证据：

| 类别 | 必留证据 |
| --- | --- |
| 生命周期 | start/stop/status 输出、PID/端口、进程树、DSH 重开前后、崩溃恢复、重复启动拒绝 |
| Registry | manifest（facts/topics/generated_at/corpus_digest）、与生产 topics 集合 diff、重建日志 |
| Fact API | 契约测试、401/403/405、scope、stale 响应、health |
| 召回 | 20 条独立查询的注入原文、Fact Hit、token、延迟、回答评分、fallback 记录 |
| 安全 | 生产 memories 前后文件树/SHA、写请求计数、Executor 实例数 |
| 回滚 | 实际执行记录（不是文档假设） |

不要混用以下口径：

- **Topic Hit ≠ Fact Hit ≠ 回答正确**；
- **Fact API 200 ≠ 注入成功**；
- **服务端口起来 ≠ capture/commit 闭环**；
- **Worker 跑过 ≠ 24h 窗口有效**（本次已中断）；
- **Registry 生成成功 ≠ 与生产 Topic 同步**（本次差 17 个）。

---

## 8. 需要用户/负责人先决定的事项

| ID | 决定 | 影响 |
| --- | --- | --- |
| D1 | 生命周期宿主：reflex 进程内 supervisor vs DSH 外 per-user Task Scheduler/launcher | 决定 DSH 重启后服务是否存活；当前事故证明进程内子进程有被 Job 杀掉的风险 |
| D2 | 1939 去留：保留过渡 shim vs 验证官方插件直连 1934 后移除 | 直接影响 capture/commit/MCP；未验证前不得移除 |
| D3 | 多项目 scope：根 scope + 项目列表 vs 多实例 | 不解决只能覆盖 1/8 项目 |
| D4 | Fact API 是否作为 reflex 必需依赖 | 建议“可选增强 + native fallback”，不作为单点 |
| D5 | 24h Worker 窗口：重启后重新计时 vs 接受已中断 | 影响 Phase 5.11 最终验收措辞 |
| D6 | 是否先刷新 live Registry 到 349 topics | Fact API 上线前的硬前提 |
| D7 | 合并形态：接口合并 vs 单仓库 subtree | 影响代码搬迁与路径兼容 |

---

## 9. 回滚方案

### 9.1 reflex 侧

- 备份：`C:/Users/LYM/.dsh/profiles/desktop/cordis.patch.yml.bak-reflex-20261128`
- 回滚：恢复该文件，或把 reflex 条目 `mode` 改为 `off`，重启 DSH。
- 回滚后官方插件不受影响；reflex 的 shadow 审计文件保留，不删除。

### 9.2 Fact API

- 停止 1940；删除/禁用 reflex 配置 `memoryOps.factApi.enabled`；
- 不影响 OpenViking、官方插件和 native 召回；
- key 文件不写入仓库，回滚时保留但不复用。

### 9.3 Proxy / Worker

- Proxy：按 `PROXY_LIFECYCLE_HANDOFF.md` 杀进程树；registry 可回滚到 `_work/p59-registry/registry.pre-p511.20261129T024813`，但必须先验证 facts/generated_at。
- Worker：写 `_work/p59-shadow/STOP_REQUEST`，等待优雅停止；保留 state/report，不清空。
- 两者都不修改生产 Topic。

### 9.4 生产记忆

- 任何合并步骤不得删除/迁移/改写生产 Topic；
- 如需恢复配置，只恢复被改的配置块，不覆盖整份文件；
- Baseline V3 / RC1 / RC2 保持只读。

---

## 10. 关键文件索引

| 文件 | 用途 |
| --- | --- |
| `D:/OpenVikingData/dsh-memory-reflex/README.md` | reflex 当前能力、shadow 部署、release 状态 |
| `D:/OpenVikingData/dsh-memory-reflex/core/config/schema.mjs` | scope/config 硬校验（单项目限制） |
| `D:/OpenVikingData/dsh-memory-reflex/core/security/scope.mjs` | URI scope 校验与磁盘路径映射 |
| `D:/OpenVikingData/dsh-memory-reflex/index.mjs` | 8 个运行时事件注册 |
| `D:/OpenVikingData/dsh-memory-reflex/docs/handoff/phase5.10-recall/README.md` | 召回职责移交与 20 查询结果 |
| `D:/OpenVikingData/dsh-memory-reflex/docs/handoff/phase5.11/PROXY_LIFECYCLE_HANDOFF.md` | 1939 lifecycle 契约（参考实现） |
| `D:/OpenVikingData/service_manager/config/ov-services.prod.json` | 三服务定义/健康/退避参考 |
| `D:/OpenVikingData/memory_ops/docs/FACT_API_CONTRACT.md` | Fact API 唯一契约 |
| `D:/OpenVikingData/memory_ops/fact_api.py` | Fact API 实现 |
| `D:/OpenVikingData/memory_ops/README.md` | memory_ops 能力、阶段、只读边界 |
| `D:/OpenVikingData/_work/p59-registry/registry/manifest.json` | 当前 live Registry 事实（332 topics/9409 facts） |
| `D:/OpenVikingData/_work/p59-shadow/status.json` | Worker 陈旧状态（state=running 但进程已死） |
| `D:/OpenVikingData/_work/p511-root/STATE.json` | Phase 5.11 现场、报告/Manifest 快照 |
| `D:/OpenVikingData/custom-memory/README.md` | Topic Schema、Phase 4.1/5.x 验收与限制 |

### 10.1 版本/哈希快照

| 项 | 值 |
| --- | --- |
| OpenViking | 0.5.3 |
| DSH 官方插件 | 0.5.42 |
| reflex package | 0.1.0（实验性，非生产 active） |
| reflex HEAD | `0243878` |
| live Registry manifest | `D:/OpenVikingData/_work/p59-registry/registry/manifest.json`，当前 counts 332/9409，generated_at 2026-11-28T20:25:21Z |
| Phase 5.11 临时报告 | `memory_ops/PHASE5_11_REPORT.md`，SHA256 `e79085b6...f09ff30b`（后续可能更新） |
| Phase 5.11 临时 Manifest | `_work/p511-deploy/DEPLOYMENT_MANIFEST_5_11_INTERIM.json`，SHA256 `b42482e1...359d18`（后续可能更新） |
| Baseline V3 | `D:/OpenVikingData/_baseline/baseline-v3-20261127/` |

---

## 11. 接手后前 10 步

1. 只读复核本文 §1 的端口、PID、health、Registry counts。
2. 确认 reflex 工作树状态；把脏改动与未跟踪实验文件单独保存，不直接合并。
3. 与负责人确认 D1/D2/D3/D4/D5/D6/D7。
4. 经授权恢复 1939 与 worker；先 1934 ready，再 1939，再 worker。
5. 重建 live Registry 并核对 349 topics；不要用旧 332 registry 验收。
6. 在隔离环境跑 reflex 现有测试（README 口径：242 pass + 4 live-only skipped；OPENVIKING_LIVE=1 时 246）和 lifecycle 草案测试。
7. 实现 M1 生命周期最小闭环；先隔离端口，不要直接动生产。
8. 实现 M2 Fact API 客户端 shadow；记录对比，不注入。
9. 解决多项目 scope；用 8 个项目各至少 2 个真实查询验证。
10. 真实 DSH GUI 新会话验收；全部通过后，才讨论 active/Canary。

---

## 12. 交接边界声明

- 本文档描述的是**合并方案和现场事实**，不代表 Phase 5.11 已验收，也不代表 reflex 已具备生产能力。
- 未验证项：官方插件直连 1934 的 capture/commit/MCP、DSH 重开后的服务存活、Fact API 生产部署、多项目 scope、真实 GUI 全链路、Windows 重启/开机恢复。
- 已中断项：24h Worker 窗口（2026-11-29 14:05 中断，不能宣称通过）。
- 未授权项：生产 Admin Strict、生产 Executor、Canary 执行、Baseline V4、定时任务。
- 本文件生成时生产 Topic 正文零修改；所有服务重启/配置变更都需要单独授权。
