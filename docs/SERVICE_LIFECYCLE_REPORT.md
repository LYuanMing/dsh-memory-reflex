# 服务生命周期报告（m14964 / I 工作流）

**状态**：Existing manager verified / Hardened (PID reuse guard + single-instance lock) / Graceful DSH-exit survival probed / Cold reboot recovered manually / Isolated Memory Stack controller implemented / Not installed as persistent service / Rollback documented
**日期**：2026-11-29
**范围**：OpenViking 1934、Recall Proxy 1939、Memory Worker 的进程宿主、依赖顺序、健康与恢复；隔离 Memory Stack（registry sync + Fact API `--watch-current`）的受控生命周期。Reflex 不直接启动全局服务，也不在 agent/disposed 时停止它们。

## 1. 结论

1. 机器上已有统一生命周期管理器 `D:/OpenVikingData/service_manager/ov-services.ps1`（16.6 KB）与 supervisor（12.3 KB），不是本次新建；它管理 3 个服务并提供 start/stop/restart/status/health-check/install/uninstall/plan/dsh-status。
2. 2026-11-29T08:35Z 真机 status：`openviking` 1934 healthy（PID 10800，/ready ready）；`recall_proxy` 1939 healthy（PID 2920 wrapper + PID 12704 listener，upstream reachable，registry v3 332 topics/9409 facts）；`memory_worker` running（wrapper 8492，daemon 6492，queue backlog 0）。
3. 依赖 DAG 已配置：recall_proxy → openviking；memory_worker → openviking；ollama 是外部依赖（不由此管理器启动）。
4. 进程宿主独立于 DSH：当前 3 个服务的父进程链已断开（父 PID 不存在/为独立 cmd），说明 DSH 退出后服务仍在。2026-11-29 增加受控探针：独立 headless DSH 经 `ov-services.ps1` 启动隔离 supervisor/service，DSH exit 0 后两者仍存活（§10）。仍未做强制杀 DSH、注销/重启机器测试。
5. **生产未安装**计划任务，**生产 supervisor 未运行**；隔离探针中 supervisor 已启动并被停止。Windows Service 模式不可行（当前 medium integrity，非管理员）。所以“开机自启 + 崩溃自动重启”只有配置和脚本，没有落地。
6. 本次加固：stop 路径增加 **PID 复用防护**。旧实现只凭 pid 文件里仍存活的 PID 就把它加入停止列表；现在必须同时匹配服务名与命令行 matcher，否则写 `stop.pid_reuse_ignored` 并删除陈旧 pid 文件。
7. ~~仍缺少跨进程 single-instance 锁~~：2026-11-29 已加 `lib/ov-lock.ps1`，对 start/stop/restart/start-all/stop-all 加排他锁；并发持有与死 PID 回收已在本机验证（见 §8）。

## 2. 服务依赖与动作

| 服务 | 端口 | 依赖 | 健康 | 停止模式 |
|---|---:|---|---|---|
| openviking | 1934 | — | `GET /ready`，expect status=ready、agfs=ok | terminate |
| recall_proxy | 1939 | openviking | `GET /healthz`，healthy=true，require upstream | terminate |
| memory_worker | 0 | openviking | `status.json` state=running，updated_at ≤180s | stop_file + EMERGENCY_STOP |

启动顺序：openviking → recall_proxy → memory_worker；停止顺序反向。配置里有 `block_if_exists` 紧急停止标记，存在时拒绝启动 Worker。

## 3. 已实现的控制

- `status -Json`：返回每个服务的 pids、pid_file_pid、port_state（owned/CONFLICT）、port_owner（PID/Name/CommandLine）、health data、deps_ok、degraded_reason、manual_stop、suspended、depends_on。
- `start`：已运行且健康时返回 already_running；进程存在但 unhealthy 时拒绝；端口被其他进程占用时拒绝；启动后等待健康，超时报 start.unhealthy。
- `stop`：先按 matcher 找进程，再按 pid 文件补全；支持 graceful（memory_worker STOP_REQUEST）与 terminate；超时后 force tree kill；停止后检查端口释放。
- `restart`：stop → start，并写入事件。
- supervisor 配置：poll 15s、health_fail_threshold 3、重启退避 5/10/30/60/120s、每小时最多 12 次、稳定 300s 后重置；scheduled task 名称与 watchdog 间隔已配置。
- DSH 诊断：`dsh-status` 读取 ovcli.conf / cordis patch / proxy 请求日志，最近 500 行按路由聚合；`dsh-fallback-plan` 只打印回滚计划，不自动修改 DSH。
- 事件：`service_manager/state/events.jsonl` 记录 start/stop/refused/port_conflict/force_kill/action.*。

## 4. 真机证据

- status JSON（2026-11-29T08:35:16Z）：
  - openviking: `port_state=owned`，`port_owner.pid=10800`，health `status=ready`，latency 56ms。
  - recall_proxy: `pid_file_ok=true`，health `healthy=true`，upstream reachable，registry `topics=332 facts=9409`，`read_only=true`。
  - memory_worker: `pids=[8492,6492]`，health state=running，queue backlog=0。
- 进程父子：12704 → 2920 → 父 9144（已不存在）；6492 → 8492 → 父 4356（已不存在）；10800 → cmd 14980 → pwsh 21724。父链断开而服务仍健康，说明不是挂在当前 DSH 会话的进程树上。
- `plan` 输出：start order 与依赖；`service mode feasible=False`，理由是 medium integrity，sc.exe 创建服务需要管理员。
- 计划任务查询：`Get-ScheduledTask -TaskPath '\OpenViking\'` 无结果；`supervisor.json` 不存在。
- Job Object / DSH 退出探针（2026-11-29）：独立 headless DSH 经 `ov-services.ps1` 启动隔离 supervisor/service，DSH exit 0 后 supervisor 22020 与 service 11588 均存活；服务管理器 stop 路径清理成功。详见 §10 与 `docs/evidence/JOB-OBJECT-20261129.txt`。
- 本轮修改后 `ov-services.ps1 -Action status -Json` 解析并执行成功（exit 0）。

## 5. 修改记录

`service_manager/lib/ov-actions.ps1` `Ov-StopService`：

- 旧：pid 文件 PID 仍存活就加入停止列表，不校验命令行。
- 新：校验 `match.names`、`match.all`、`match.none`；不匹配则写 `stop.pid_reuse_ignored`，删除 pid 文件，不杀该进程。
- 这降低“PID 被系统复用后误杀无关进程”的风险，但不等于完整进程身份证明（没有校验启动时间/二进制哈希）。

## 6. 限制

1. **没有安装持久化**：没有计划任务、没有 supervisor、没有 Windows Service；重启机器后需要手动启动或由用户授权安装任务。
2. ~~没有 single-instance 锁~~：2026-11-29 已加 `lib/ov-lock.ps1` 并验证并发互斥与死 PID 回收（§8）；锁只覆盖同一 StateDir，不是内核 mutex。
3. **Job Object 只验证了 graceful DSH 退出**：受控探针中 `Start-Process` 路径的 supervisor/service 在 DSH exit 0 后存活；2026-11-29 用户重启机器后 3 个服务全部停止、手动 `start-all` 恢复（§11）；未测强制杀 DSH、注销/重启后的自动拉起、外层 job 关闭。
4. **PID 复用防护不完整**：只匹配名称+命令行，不包含 start_time token；极端情况下同名同参数的新进程仍可能被误认。
5. **生产 supervisor 未真机运行**：隔离探针已启动/停止过 supervisor，但退避、max_restarts、maintenance 仍只是配置与代码，未验证。
6. **Worker stop_file 语义**：停止依赖 Worker 自己处理 STOP_REQUEST；未测强制终止后的队列恢复。
7. 1939 是兼容 shim，不是永久架构；当前 capture/commit 仍经 1939（只读代理）。
8. 没有修改 1934/1939 的监听地址、端口、生产配置；本报告不作为生产发布依据。
9. 隔离 Memory Stack 控制器（§13）是独立 Python 进程，未接入 `service_manager`、未安装为持久服务；它不管理生产 1934/1939/worker。

## 8. 单实例锁（2026-11-29 加固）

新增 `service_manager/lib/ov-lock.ps1`：

- `Ov-EnterManagerLock` 在 `state/manager.lock` 上用 `FileMode.CreateNew` + `FileShare.None` 创建排他锁，写入 pid、action、acquired_at、process_start；`Ov-ExitManagerLock` 只删除自己 pid 仍持有的锁。
- 只对 mutating actions（start/stop/restart/start-all/stop-all）加锁；status/health-check/dsh-status 不阻塞。
- 锁冲突时每 200ms 重试；持有者 pid 已死则收回；持有者存活但超过 `StaleSeconds=600` 则拒绝强拆，抛错给调用方，避免误杀长耗时 stop。
- 默认等待 30s，超时抛 `TimeoutException`，由现有 catch 转成 action.timeout。

验证（`service_manager/tools/test-manager-lock.ps1`，证据 `docs/evidence/SERVICE-LOCK-20261129.txt`，SHA256 `0EAA7EB4...E4479`）：

- 两个并发子进程 A/B 各自请求锁并持有 1.5s；A 09:38:47.973–09:38:49.538，B 09:38:49.609–09:38:51.168，区间不重叠，`overlap=false`。
- 写入 pid=999999 的死锁文件，下一次进入成功回收并取得锁（`staleReclaimed=true`）。
- 通过锁路径执行 `-Action start -Service openviking -Idempotent` 返回 `already_running`，未重启服务。

限制：锁只覆盖同一 `StateDir`；不阻止绕过 ov-services 直接启动进程的用户；锁文件不是内核级 mutex（进程崩溃后依赖死 PID 回收）；PID 复用防护仍是名称+命令行，不是二进制哈希。

## 9. 下一步（需用户授权）

1. 授权后安装 supervisor/计划任务；graceful DSH 退出已验证（§10），还需跑重启机器与强制终止 DSH 的测试。
2. 增加 state 目录级原子锁（create-exclusive + stale PID 检查），覆盖 start/stop/restart。
3. 为 Worker 增加队列恢复与强制终止演练。
4. 在固定维护窗口验证 backoff 与 circuit breaker，不触发生产写。

## 10. Windows Job Object / DSH 退出探针（2026-11-29）

问题：服务管理器用 `Start-Process`（hidden + redirected stdio）启动服务，DSH 的 subprocess runner 有 kill-on-close job；DSH 退出时是否会杀掉管理器启动的 supervisor/service？

方法：独立 headless DSH + mock provider；单个 tool call 内分别执行：

1. 与 `Ov-StartService` 相同的 `Start-Process` 参数（hidden + `-RedirectStandardOutput/-RedirectStandardError`）；
2. `ov-services.ps1 -Action start` 启动隔离单服务配置；
3. `ov-services.ps1 -Action supervisor-start` 启动隔离 supervisor，由它启动同一服务。

headless DSH exit 0 后，在另一个 shell 读取 PID 并检查 `Get-Process`。

结果：

- (1) sentinel PID 8184 存活。
- (2) service PID 15824（18:35:52 启动，18:35:53 healthy）在 DSH 退出后存活；`stop` 返回 ok 且进程消失。
- (3) supervisor PID 22020 与 managed service PID 11588 均存活；`supervisor.json` cycle=4、heartbeat `2026-11-29T10:38:54.492Z`、service running；`supervisor-stop` 停止 supervisor 后 service 仍存活（预期分离），随后手动清理。
- 负结果：tool 进程内 `CreateProcessW` + `CREATE_BREAKAWAY_FROM_JOB` 失败 `ERROR_ACCESS_DENIED` (5)；`Start-Process`/WMI 子进程 `IsProcessInJob(NULL)=true`，不能据此判断 job 归属。

结论：在本机，经 `ov-services.ps1` 的 `Start-Process` 路径启动的 supervisor/service 能跨 graceful headless DSH 退出存活；原先“Job Object 可能杀服务”的限制对该路径不成立。

限制：只测 graceful exit 0；未测强制杀 DSH、注销/重启、外层 job 关闭；未证明 job 身份；隔离单服务配置，生产 supervisor 未安装/未运行；未验证开机自启。证据 `docs/evidence/JOB-OBJECT-20261129.txt`。
## 11. 冷启动恢复：用户重启机器（2026-11-29）

用户于 19:06 左右重启 Windows。重启后：

- 19:11:19 本地 status：openviking / recall_proxy / memory_worker 全部 `running=false`，端口 1934/1939 空闲，pid 文件仍是旧 PID（2920、8492）；1934/1939/1940/1941 全部 connection refused。
- 19:11:40–19:12:26 执行 `ov-services.ps1 -Action start-all -Wait -Json`：openviking pid 11800（1934，24s 后 healthy）、recall_proxy pid 22304（1939，3s 后 healthy）、memory_worker pid 6840（18s 后 healthy）；依赖顺序由管理器执行。
- 恢复后 1934 `/health` 200（0.5.3）、1939 `/healthz` 200（5.9.1，upstream reachable，read_only=true），worker status state=running、queue backlog=0、last_error=null。
- 旧 24h Worker 窗口在重启时中断（原 started_at 2026-11-29T07:43:15Z）；新窗口 run_id=run-20261129T111209Z、started_at 2026-11-29T11:12:08Z，旧窗口不计入新 24h。
- 桌面 DSH 进程 19:08:19 启动；Reflex 审计 11:08:53.655Z 记录 `state_restored`（facts=0/injections=0/ledger=0）与 `agent_created source=resume`；加载代码为 HEAD 4ecc01b2ead4183e8cafb3fcf13023758a00d63a。
- Shadow 窗口以 11:12:08Z（1934+1939 均 healthy）重新切分，codeVersion=4ecc01b；11 次决策、1 session、0 天，均为本 agent 自己的重启后工具负载。
- 官方 capture 传输恢复：recall_proxy 请求日志自 19:12 起多次 `POST /api/v1/sessions/dsh-session-3a934d98-.../messages` 200，read_only=true、upstream 200；本轮未强制 commit。
- 隔离 Fact API 1940/1941 不由管理器托管，重启后仍停止；属于隔离评估资产，未计入生产恢复。

证据：`docs/evidence/REBOOT-RECOVERY-20261129.txt`；D-080。

限制：这是**手动**冷启动恢复，证明服务能起来、依赖顺序与健康检查有效，**不证明开机自启**；只做了一次重启，没有重复冷启动、强制杀 DSH、注销/关机变体；Worker 新 24h 窗口在记录时只有秒级数据；Shadow 新窗口的 11 次决策全部是 agent 自身负载，不能当质量样本。


## 12. 只读栈状态检查（2026-11-29）

- 新增 `tools/stack-status.mjs`：只读检查 publisher CURRENT/PUBLICATION 与逐文件 SHA256、Fact API `/v1/health` 的 pointer_generation/counts/validated/read_only、recall_proxy `/healthz` 的 health/upstream/registry、OpenViking `/health`、worker `status.json` 的 state/backlog/updated_at。
- publisher 与 Fact API 的 generation 不一致默认 warning，`--require-generation-match` 才失败；proxy 与 publisher 的 registry counts 不一致只 warning（生产未切换是预期状态）。
- 真机运行：publisher `gen-20261129T0849166-3027cede` 10,144/367；proxy 仍 9,409/332（warning）；OpenViking 0.5.3；worker running/backlog 0/stale 12s。
- 测试：`test/unit/stack-status.test.mjs` 6/6；D-084。
- 限制：只读探测，不证明内容正确或可写；generation 契约只覆盖 pointer 与 counts；worker stale 阈值是启发式；不替代 release-check。

## 13. 隔离 Memory Stack 控制器（2026-11-29）

目的：把 `registry_sync --watch` → 不可变 publication → `fact_api --watch-current` 串成受控服务，验证 start/status/stop/restart/ensure-running、进程身份、端口、健康与 generation 校验；不接触生产服务、端口或 publication。

实现：`memory_ops/memory_stack.py`（D-091）。首次 start 写 `stack.json`，运行时状态写 `stack-state.json`，日志在 `logs/`；start 先执行一次同步确保 CURRENT.json，再启动 sync watch 与 Fact API watch-current；status 校验 sync 身份、health 可达、health PID、pointer generation、端口与 launcher；stop 只对核验过 command line 或 creation time 的 PID 使用 `taskkill`，未知端口占用时拒绝启动而不杀监听者；Windows 端口探测用 bind 探针，避免 backlog 满时 connect 误判。

真机（Fact API 127.0.0.1:1956，stack root `_work/stack-lifecycle`，`_work/probe-memory-stack.py`）：

- start ok=true，generation `gen-20261129T1440024-8237e4a4`，Fact API PID 18384；独立 CLI status ok=true 且 generation 一致。
- 修改 topic 后 watch sync 发布 `gen-20261129T1440067-a91102c1`；Fact API 不重启、PID 不变、total 2→3。
- `taskkill` 服务 PID 后 status ok=false（`fact_api_unreachable`、`fact_api_port_closed`）；`ensure-running` 恢复，新 PID 8616、generation 不变、total 3。
- stop ok=true、portOpen=false；端口冲突时 start 拒绝且 listener 保持绑定。
- start/status 为不同 OS 进程，服务跨控制器 CLI 退出存活；手工在同一 DSH 会话中 start 后，下一次工具调用 status 仍 ok=true（见 D-091）。
- 统一只读检查（D-092）：`tools/stack-status.mjs` 新增 `--memory-stack-root/--memory-stack-python/--memory-stack-cwd`，调用 `memory_stack status --json` 并把 sync 身份、Fact API health/PID、pointer generation、端口与 issues 合并进同一个 stack report；不启动、不停止、不修改服务。真机正例 exit=0、publisher/fact-api/memory-stack/generation-match/generation-counts 全 ok；stop 后同一命令 exit=1，定位到 `request_failed:fetch failed` 与 `sync_not_running`/`fact_api_unreachable`，publisher 仍 ok。

测试：`test_memory_stack.py` 3/3、`test/unit/stack-status.test.mjs` 8/8；全量标准 340 tests / 331 pass / 9 skipped、live 340/340（`tests-full-20261129bf.txt`、`bg.txt`）；memory_ops 217 tests OK（`docs/evidence/tests-memoryops-20261129stack.txt`，SHA256 `7E2E1C7A…`）。证据 `docs/evidence/MEMORY-STACK-20261129.json`（`0B019DE4…`）、`.txt`（`01759088…`）、`MEMORY-STACK-UNIFIED-20261129.txt/.json`、`MEMORY-STACK-UNIFIED-FAILURE-20261129.json`；快照 `_backup/memory_ops-20261129T2245.zip`（`1BE1DD19…`）。

限制：Windows-only detach 与身份回退；未接入 DSH 插件启动或 `service_manager`；无开机自启/Windows Service；未做真实 SIGKILL 控制器 supervisor、多控制器并发、跨卷/生产规模；生产 Active 仍 blocked。

## 11. 24h Worker 观察窗与意外停止后的恢复（2026-12-03）

- 旧 run `run-20261130T013745Z` 从 2026-11-30T01:37:45Z 跑到 2026-12-02T09:19:11Z，**55.69 小时**、18,789 cycles、509 个事件，backlog 0、unprocessed 0、dead letters 0；状态 done 169 / done_no_actions 82 / empty_diff_observed 258 = 509。发现延迟 p50 5.664 s、p95 11.663 s；提案 raw 4,912 / valid 4,783 / stale 0。
- 随后进程消失，但 `status.json` 仍显示 `state=running`（status 文件最后更新 09:19Z），`last_error` 为 `tasks query failed with HTTP status 0`；`ov-services.ps1 status` 正确报告 memory_worker `running=false, pids=[]`。即 24h 观察窗已超过，但**没有 supervisor 自动重启，status.json 会陈旧**。
- 2026-12-03T00:04:17Z 手工 `start -Service memory_worker`：launcher pid 8400、daemon pid 33200、runId `run-20261203T000418Z`。启动时发现 342 个待处理事件（旧 run 已处理 509；停机期间累计 diff），backlog 342。
- 约 9 分钟后 backlog 0：总事件 863，done 184 / done_no_actions 168 / empty_diff_observed 511 = 863；dead letters 0、attempts>1 0、duplicates suppressed 13,529、本进程处理 354；executor 未启用、worker 生产写入 0、state 外写入 0、HTTP 仅 GET。
- **11/11** 检查：超过 24h、旧 run backlog 0、无死信、509 事件全计数、manager 检出停止、重启成功、342 backlog 被恢复、最终清零、863 全计数、无死信/重试、只读边界保持。
- 证据：`docs/evidence/WORKER-24H-RECOVERY-20261203.json`（2,906 B，SHA256 `1ec8cc3a4f6c4adfa01cda89fb3279776478db38155ddef08d61a62f9a11f008`）。
- 限制：旧进程退出原因未记录；无 supervisor/自动重启；重启后的新 run 只有几分钟，不构成新的 24h 窗口；只验证只读 shadow worker，不验证 LLM 裁决、Executor 或生产写入。
