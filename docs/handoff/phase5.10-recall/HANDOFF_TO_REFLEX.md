# Phase 5.10.1 Handoff — Fact-level Recall → dsh-memory-reflex

生成时间：2026-11-29 01:50 +08:00  
状态：**已按用户 m08113 重新划分停止**（召回策略归 dsh-memory-reflex；memory_ops 专注记忆演进）

> 本文件只记录真实证据，区分“已验证 / 推断 / 未验证”。不声称任何未实测效果。

## 0. 边界声明

- **未部署**：live 1939 仍是 5.9.1 旧代码；工作树改动是未完整验证的实验版本，保留但不 revert。
- **未重启 live 服务**，未改 DSH 配置，未写生产 OpenViking 1934（全部只读 search/context）。
- 测试实例 1940/1941/1942/1943 已停止（当前仅 live 1939 的旧进程在监听）；未重启/未替换 live 1939。
- 未改 Schema / Memory Policy / quota / scoreThreshold；未降语义阈值；未启用生产 Executor / Admin Strict / Canary 写；未批量改删迁移 Topic；未冻结 V4；未创建全库周期 LLM 任务。
- **fact-level recall 仅作为共享检索基础设施保留**，不再作为 DSH 主动召回控制器；G4/G5 门禁移交 Reflex，不计为 memory_ops 失败。

## 1. 工作树相对启动版本（5.9.1）的改动

基线：`D:/OpenVikingData/_work/p510-recall/baseline_src/`，SHA256 清单 `baseline_src/SHA256_5_9_1.txt`。D:/OpenVikingData 不是 git 仓库（已确认无 .git），该快照是“启动版本”的唯一定义。

| 文件 | 状态 | 当前 SHA256 | 基线 SHA256 | 行为差异 |
|---|---|---|---|---|
| `README.md` | unchanged | `27e71ab54ca7b360b43f0da91cdbf233a877bda4f0a0bc24dcd3409b7c490dd7` | `27e71ab54ca7b360b43f0da91cdbf233a877bda4f0a0bc24dcd3409b7c490dd7` | 未改，SHA 与 5.9.1 相同。 |
| `__init__.py` | changed | `7dd4dfb0b9dd95ff0e8922f0db45dcc6b004b32967cf3847057949acf61c839f` | `949c8ab7507fb74aaa86b6fed42ce0359ee61163d8e4dc0f0c27d26c3284d00f` | 包版本号 5.9.1 -> 5.10.1。 |
| `__main__.py` | unchanged | `f3b8624b991230a7ce91982d2e15e184418c816893e852c9ca56903563591c66` | `f3b8624b991230a7ce91982d2e15e184418c816893e852c9ca56903563591c66` |  |
| `assembly.py` | changed | `6a6b04fb7cade80b319834c4c437aef4868619fc38de11b35c29c5d68cbd15b2` | `ec74e8669014d7d9e4c26a4fd60cbddcdcce1114e03570947d8fe6c6a608445b` | 新增 reserved_non_topic_tokens：先从同一预算为 Profile/Preferences/Resources 等非 Topic 块预留额度，再放投影 Topic，剩余回填；新增 kept/dropped 统计，最终 used<=budget。 |
| `candidate_pool.py` | new | `4fff680d1bc96a879ab3a24475d5c8139e1b218ad928eb7dd7b949ab813a35fe` | `—` | 新文件。用同一只读 search API 的 mode=list 向 <space>/memories/topics（必要时 peers）请求未裁剪候选，客户端按 exclude_uris、Registry 已知 topic、sidecar、peer_scope、上限过滤并记录丢弃原因；失败降级 native entries。 |
| `config.py` | changed | `80f91b484db0f65be63c77a23957bf3b364a5bfcec48984875cb89f9abfb73bf` | `6a9546cb8512539358693a6899888ca7b51235f76351046b1cdee10167e0cdb7` | 新增候选池/投影控制与 CLI 开关：candidate_pool_enabled=True, candidate_pool_limit=400, candidate_pool_timeout=1.5, candidate_pool_peers=True, peer_pool_limit=20, max_projection_topics=400, min_projection_tokens=512, freshness_workers=8。 |
| `logging_util.py` | unchanged | `12edbb2d2f784a0270f3a1586d844770d68db8c9fbbc27282d6320d4f48146e6` | `12edbb2d2f784a0270f3a1586d844770d68db8c9fbbc27282d6320d4f48146e6` |  |
| `projection.py` | changed | `0fd37f44d38d02b2e1f8565a55fbc363a316a7ae2f815063a4640967cdd6e1af` | `1a4dd3c8013a354e37040ae84bbb08ddf4c1f2941ecb0149698287ad6296ec6e` | 新增优先级投影 arm：按历史/假说/冲突/差异意图重排区块并补齐中文意图词，记录 selection 诊断；BM25 索引进程内缓存；冲突检测仅在需要时、限 top160+80。 |
| `proxy.py` | changed | `35d8a6d2de7db57ff9cba9fa23413638c818fb7512be961b0b3142aad20b65e9` | `f5535e6ec919c8c02262cef74cdda99b99c8d77c9217663230e0714df5ed3d78` | 重排 _enhance：候选池 -> 并行 freshness -> 投影（先于 freshness）-> assembly；stale 重建一次且不泄漏；assembly 只把实际投递 topic 作为 projected_uris；新增 candidate_pool/fact_selection 等字段。 |
| `registry_view.py` | unchanged | `25c75f149e417d639cd0d583f8029df502b4004bae175fa1467851906d4d957a` | `25c75f149e417d639cd0d583f8029df502b4004bae175fa1467851906d4d957a` |  |
| `upstream.py` | unchanged | `8fa5323a5d5981d9b654b5913afa8f53bb8bb9bf489a60a76f30c2c3789a1bbc` | `8fa5323a5d5981d9b654b5913afa8f53bb8bb9bf489a60a76f30c2c3789a1bbc` |  |

- 未改：`__main__.py`、`logging_util.py`、`registry_view.py`、`upstream.py`、`README.md`、启动/停止脚本。
- 新增：`candidate_pool.py`（基线不存在）。

### 关键行为差异

1. **候选池前置**：`candidate_pool.py` 用同一只读 `/api/v1/search/search` 的 `mode=list` 显式向 `<space>/memories/topics`（`peer_scope != actor` 时加 peers）请求未裁剪 topic 候选，再客户端过滤：`exclude_uris`、Registry V2 已知 topic、sidecar、peer scope、`max_projection_topics` 上限；丢弃记 `excluded_uri / sidecar_entry / not_topic_uri / registry_unknown / other_peer_scope / pool_cap`。
2. **投影先于 freshness**：`proxy.py` 先对全部 accepted 候选投影，再只对实际投递 topic 做 freshness；stale 时用 fresh 集合重建一次，stale 永不进入输出。
3. **统一 token 预算**：`assembly.py` 先从同一 budget 预留非 Topic 上下文（Profile/Preferences/Resources），再放投影 Topic，剩余回填；最终 `used<=budget` 由代码保证。
4. **意图优先级投影**：`projection.py` 增 `_query_projection_priority`：按历史/假说/冲突/差异意图重排 Current/Historical/Hypotheses，补齐中文意图词，记录 selection 诊断；BM25 索引进程内缓存（约 0.97s 首建），冲突检测改为仅 `plan.wants("conflict")` 时、限 top160+80。
5. **诊断字段**：`fact_projection` 增加 `candidate_pool`、`fact_selection`、`projected_topic_uris`、`candidates_total/fresh`、`non_topic_*`、`kept_*`、`stale_uris`；fallback 标记带 pool 信息；日志记录 `pool_drop_counts`。

## 2. 20 条回归查询集（Phase 5.9.1 冻结集，未改）

文件：`D:/OpenVikingData/_work/p510-recall/harness/queries.py`，SHA256 `116dd26d21547f499c9ad4570bc129277ac882a1c9425d0d27f19c623c1b383c`。

| ID | 查询 | 目标 topics |
|---|---|---|
| R01 | 目前 OpenViking 自定义话题记忆架构有哪些已知限制？ | openviking/topic-memory-schema<br>openviking/topic-recall-capacity |
| R02 | sparklink-eval 的 BS21E 测试模式收发链路的关键约束是什么？ | sparklink-eval/test-mode-与高吞吐收发路径<br>sparklink-eval/rx-admission-domain<br>sparklink-eval/es-rx-window-admission |
| R03 | 6TiSCH battery-free 的 perf3 实验里，负载轴为什么要由固件自报？ | 6tisch-battery-free/power-and-performance<br>6tisch-battery-free/experiment-data |
| R04 | Hi2821/BS21E 的 SLE 数据路径目前卡在哪一步？ | sparklink-eval/sle-multi-data-per-event<br>sparklink-eval/bs21e-sle-multi-data-goal |
| R05 | 6TiSCH parallel join 的合并请求为什么容易丢？ | 6tisch-parallel-join/simulator |
| R06 | A 股盘前日报的外部市场数据取数有哪些硬约束？ | a-share/data-interfaces<br>a-share/daily-workflow |
| R07 | OpenViking 的 Baseline V3 冻结了哪些内容？ | openviking/memory-type-ownership<br>openviking/topic-recall-capacity<br>openviking/legacy-events-20261127 |
| R08 | DSH OpenViking 插件当前 recallExcludeUris 排除了哪些类别？ | openviking/dsh-plugin-config |
| R09 | r4537a window program minimal radiating set 的关键结论是什么？ | sparklink-eval/r4537a-window-program-minimal-radiating-set |
| R10 | BS21E 烧录正确判断有哪些可靠信号？ | sparklink-eval/board-a-burn-recipe-and-identity<br>sparklink-eval/hi2821-burn-and-bench |
| R11 | 6TiSCH perf3 的功率模型为什么要改成单 cell？ | 6tisch-battery-free/firmware-and-flash<br>6tisch-battery-free/power-and-performance |
| R12 | OpenViking 记忆类型职责边界 Phase 4 规定 topics 主存什么？ | openviking/memory-type-ownership |
| R13 | Hi2821 射频引擎的发送停止是怎么解出来的？ | sparklink-eval/test-mode-tx-stop-failure |
| R14 | sparklink-eval 的 libbgtp blob 分层结构是什么？ | sparklink-eval/bs21e-libbgtp-blob-layering |
| R15 | 6TiSCH perf3 图 A 的纵轴是什么？ | 6tisch-battery-free/power-and-performance |
| R16 | A 股复盘里 8 月 28 日涨停占比为什么不可得？ | a-share/daily-review |
| R17 | OpenViking Context Search 的 topics quota 是否真是硬上限？ | openviking/topic-recall-capacity |
| R18 | BS21E 的 UART 探测顺序有什么真实 bug？ | sparklink-eval/bs21e-uart-and-pinmux |
| R19 | DSH 插件 autoCapture 的 commit 触发阈值是什么？ | openviking/dsh-plugin-config<br>openviking/context-notes |
| R20 | OpenViking Fact Registry V2 的字段有哪些？ | openviking/memory-consistency-observability |

**命中定义（重要）**：`target_fact_hit` = 渲染文本中出现 *目标 topic 下任一 fact 行*；这是 topic 级宽松命中，不是 fact 级精确匹配。不要与 NEW_20 的 gold fact 命中混用。

## 3. 20 查询回归实测（同一查询集，4 个变体）

| 变体 | 端口 | 注册表/候选池 | target_fact_hit | topic 入投影 | fallback | overflow | excluded | 延迟 mean/p95 ms | final tokens mean |
|---|---|---|---|---|---|---|---|---|---|
| proxy_5_10_1_fresh | 1941 | fresh / pool on | 20/20 | 20 | 0 | 0 | 0 | 1217.4 / 2553.8 | 5892 |
| proxy_5_10_1_fresh_nopool | 1943 | fresh / pool off | 19/20 | 19 | 0 | 0 | 0 | 369.7 / 599.5 | 5287 |
| proxy_5_10_1_old | 1942 | old / pool on | 17/20 | 17 | 0 | 0 | 0 | 1162.5 / 2466.5 | 5876 |
| baseline_5_9_1 | 1940 | old / 5.9.1 baseline | 17/20 | 17 | 0 | 0 | 0 | 293.2 / 369.7 | 5289 |

要点：

- **fresh + candidate pool：20/20**，fallback/overflow/excluded 均 0；这是 R20 唯一命中的变体。
- fresh + no pool：19/20，miss R20——证明 R20 差额来自候选池（native context face 未返回目标 topic）。
- old registry + pool：17/20，miss R08/R19/R20；三个目标 topic 在旧 registry 为 STALE，被 freshness 正确拒绝，无 stale fact 注入。
- 5.9.1 baseline：17/20，同样 miss R08/R19/R20，延迟最低（293ms mean / 370ms p95）。
- 所有变体 `fallback=0 / overflow=0 / excluded_injected=0`。

### R20 miss 说明

- 查询：OpenViking Fact Registry V2 的字段有哪些？目标 topic：`openviking/memory-consistency-observability`。
- baseline/nopool：native context face entries 无该 topic；proxy 只从 entries 投影 -> 目标 topic 不在投影，fact 行 0。
- old registry：该 topic stale（新旧 doc hash 不一致），freshness 拒绝；native entries 仍无。
- fresh + pool：候选池 `mode=list` 取回该 topic，registry 校验 current，投影命中 -> R20 命中（20/20）。
- 结论（已验证）：R20 是“Stage-1 只依赖已裁剪 entries”的直接可复现案例；候选池修复对该案例有效。

### 六条 5.9 GUI 缺陷查询（Q7/Q11/Q12/Q15/Q16/Q17）

5.9 GUI 证据：`D:/OpenVikingData/_work/p59-gui/gui20-results.json`（stats：target_topic_hit 11/20、fact_hit 11/20、native_retrievable_but_not_delivered 6、excluded 0、stale protected 3、truncated 5、proxy tokens mean 3995.3 vs native 3824.4、proxy ms mean 309.3 p95 610.1、answers correct 13）。

| turn | 查询 | target_topic_hit | fact_hit | native_retrievable | mode | verdict |
|---|---|---|---|---|---|---|
| Q7 | OpenViking 的 Baseline V3 冻结了哪些内容？ | false | false | true | query_projection | partial_stale |
| Q11 | 6TiSCH perf3 的功率模型为什么要改成单 cell？ | false | false | true | native_fallback | invalid_output |
| Q12 | OpenViking 记忆类型职责边界 Phase 4 规定 topics 主存什么？ | false | false | true | query_projection | correct |
| Q15 | 6TiSCH perf3 图 A 的纵轴是什么？ | false | false | true | query_projection | correct |
| Q16 | A 股复盘里 8 月 28 日涨停占比为什么不可得？ | false | false | true | query_projection | premise_abstain |
| Q17 | OpenViking Context Search 的 topics quota 是否真是硬上限？ | false | false | true | query_projection | correct |

**复现结论（诚实）**：没有逐条精确复现。GUI 会话 transcript 已丢失，`gui20-results.json` 只有 per-turn 统计，没有当时注入的 fact 明细；重建 R07/R11/R12/R15/R16/R17 在 fresh+pool 与 5.9.1 baseline 下按“目标 topic 内任一 fact”宽松判定均命中。因此：

- 5.9 的 6 条 content-delivery miss 保留为历史证据，不能宣称已修复或已复现。
- 源码核查与 5.9 归因一致：proxy 原先只从 context face 的 `result.entries` 取 topic，而该列表已被 quota/token plan 裁剪；fact projection 因而错误依赖“已完成 Context Assembly 的 topics”，而不是权限/用户空间/Peer Scope/URI 排除后的合规 topic 候选池。
- 本轮修复方向与该归因一致（候选池前置），但新回归集只能证明 target-topic 可达性，不能证明原 GUI 期望的具体 fact 已投递。

## 4. NEW_20 held-out 查询集与结果

文件：`D:/OpenVikingData/_work/p510-recall/harness/queries_new.py`，SHA256 `5fa93c056bfb20215f6f0c458cf8470ccb65871f23e981e44a9e9083e0c78214`。

覆盖：大型 topic、正文尾部事实、精确标识符、当前值、历史值（superseded）、假说（hypothesis）、冲突、跨 topic。所有 53 个 gold fact 在 fresh registry 中预登记并校验状态（47 current / 4 superseded / 2 hypothesis）。

| ID | 类别 | 查询 | gold | v1 fact/strict | v2 fact/strict | v2 投影 topic | v2 ms |
|---|---|---|---|---|---|---|---|
| N01 | large-topic | Hi2821 射频引擎的 E2 最终结论是什么：应用能否指定发射时刻，发射时刻被量化到什么栅格？ | 3 | true / true | true / true | true | 3686.4 |
| N02 | body-tail | urgent 在 evt_sched 里的真实语义是什么？广播/扫描/发起与测试模式分别走哪条调度路径？ | 3 | true / true | true / true | true | 2299.9 |
| N03 | exact-identifier | evt_prog_program_eeq 0x489D6 有哪三道门？g_es_process_range 0x2000 | 2 | true / true | true / true | true | 789.4 |
| N04 | current-value | BS21E 实测最高吞吐 5.44 Mbit/s 用的 rate/phy/帧长/units 是多少？ | 1 | true / true | true / true | true | 1930.8 |
| N05 | historical-superseded | PERF3_MAX_TX_CELLS 到底是不是无效开关？此前结论与 2026-10-13 更正分别是什么？ | 3 | true / false | true / true | true | 956.8 |
| N06 | historical-superseded | 100 字节帧不上空的 16 字节缓冲/链式 TXPD 假说后来怎么被推翻的？ | 3 | true / false | true / false | true | 1408.2 |
| N07 | hypothesis | 把 0x00800000 写到 TXPD +0x24/+0x40 能否让 100 字节帧上空？这个假设的证据状态如何？ | 2 | false / false | true / true | true | 2347.1 |
| N08 | conflict | E2 结论存在冲突：一处说发射时刻可由应用指定，另一处说不可指定，哪个是当前结论？ | 3 | true / true | true / false | true | 2921.4 |
| N09 | cross-topic | 为什么 16 字节帧能上空而 17 字节不能？这与 T_air > units x 125 us 只发 1 帧的冻结定律 | 4 | true / false | true / false | true | 1583.3 |
| N10 | current-value | 补齐 SED 的哪 8 个半字后 witness 能解出 16 帧 burst？0xB2/0xB4 与 0xB6/0xB | 3 | true / true | true / true | true | 2299.6 |
| N11 | current-value | 接收描述符环的初始化顺序会不会决定交付？正序与反序差多少？ | 1 | false / false | false / false | false | 1185.4 |
| N12 | current-value | 元素数量或窗口密度是否决定接收交付？单元素能不能收？ | 2 | false / false | false / false | false | 2073.5 |
| N13 | exact-identifier | 厂商 RX 开启链 create_env 0x9013f376 分配多少字节、写哪个全局？set_env 写了 env+ | 2 | false / false | false / false | false | 2648.9 |
| N14 | current-value | 为什么不能连续 open 93 次？单元素单 cell 要 100% 交付的间隔与 93 cell 总时长是多少？ | 4 | false / false | false / false | false | 1297.5 |
| N15 | exact-identifier | 为什么不能把 ROM 地址跨镜像搬用？哪些地址稳定、哪些会漂移？ | 2 | false / false | false / false | false | 1424.5 |
| N16 | historical-superseded | A 股预注册里为什么禁止双阈值型？M-22 铁律内容与被废止的旧规则是什么？ | 3 | true / false | true / true | true | 862.1 |
| N17 | current-value | 极端溢价反吐规则和昨日涨停溢价/连板晋级率的使用纪律是什么？ | 3 | true / true | true / true | true | 876.5 |
| N18 | current-value | 东财 push2 接口的限流规律与哪些域免疫？此前 CDP 绕过限速造成过什么事故？ | 3 | true / true | true / true | true | 831.1 |
| N19 | current-value | 美股/港股/商品/外汇/A股各走哪个数据通道？东财明确没有哪些品种的数据？ | 2 | true / true | true / true | true | 1146.9 |
| N20 | current-value | 6TiSCH 链路不通的根因是什么？SETROOT 前缀错误导致了什么链式后果？ | 4 | true / true | true / true | true | 833.1 |

**运行 v1**（32 投影上限 + 候选池 limit 40）：fact 14/20，strict 10/20；miss N07,N11,N12,N13,N14,N15。
**运行 v2**（加意图重排/中文历史词，仍 32 投影上限）：fact 15/20，strict 12/20；miss N11–N15；strict 额外 miss N06,N08,N09。

失败原因（已验证）：

- **N11–N15**：目标 topic 不在接受的 32 个投影 topic 内（`target_topic_in_projection=false`）。直接 list 测试显示 `sparklink-eval/hi2821-rf-engine` 在 limit 40/80/120 均不出现，要到 limit 200（N11/N13）或 332（N15）才出现；返回分数 0.70–0.77，score_threshold 0.35 无法用于 topic 排序。**主题检索排名（Stage-1 retrieval/selection），不是 fact 选择问题。**
- **N07**（v1）：假说事实未投影（history/hypothesis 中文意图词缺失；假说区排在 Current 后且被 6000 token 裁掉）。v2 加意图后命中，strict 通过。
- **N05/N06/N09/N08**（v1/v2 strict）：历史/假说/冲突 gold 不一致；v2 命中部分历史 fact，但 strict 仍缺 F074（N06）、冲突 fact（N08）、跨 topic gold（N09）。
- **N16**（v1 strict）：历史 M-22 旧规则未注入；v2 补齐后 strict 通过。

**最终工作树未完整验证**：在 v2 之后又把 `candidate_pool_limit`/`max_projection_topics` 调到 400（候选池 346 条、接受 332 个 registry topic），并加入 BM25 进程缓存 + 条件冲突检测；该版本只做 N11 单条 smoke：gold F146 命中，3930.5ms（projection_ms 3525ms），used 5988/6000，accepted 332，projected 45 topics。**没有跑完整 20+20。**

## 5. 延迟 / token

| 变体 | 延迟 mean/p95 (ms) | final tokens mean | overflow |
|---|---|---|---|
| baseline 5.9.1 | 293.2 / 369.7 | 5289 | 0 |
| fresh + pool | 1217.4 / 2553.8 | 5892 | 0 |
| fresh no pool | 369.7 / 599.5 | 5287 | 0 |
| old registry + pool | 1162.5 / 2466.5 | 5876 | 0 |
| NEW_20 v1 | 1117.2 / max 2094.2 | 5876 | 0 |
| NEW_20 v2 | 1670.1 / max 3686.4 | 5892 | 0 |

候选池带来约 +0.8–1.0s；首请求 BM25 全量索引另约 +0.97s（缓存编辑后未端到端计时）。所有跑分未超 6000 token 预算。

## 6. 故障回退矩阵（严格区分已验证/未验证）

| 场景 | 状态 | 证据/说明 |
|---|---|---|
| Fact Projection 内部异常 -> native fallback | 已实现，未故障注入 | proxy._enhance 的 projection.build try/except 会置 fallback 并沿用 native blocks；本轮未构造异常。5.9 GUI Q11 有过一次 native_fallback，但属旧进程旧代码。 |
| Proxy 整个进程停止/超时 -> DSH 可用/恢复 | 未验证 | 未实测插件对 proxy 超时/失败的恢复；不修改 DSH 配置，不停止 live 1939。 |
| OpenViking 1934 暂时不可用 | 未验证 | 测试实例都依赖 1934，未做上游宕机注入。 |
| Registry 过期/不可读 | 部分验证（过期 yes；不可读 no） | 旧 registry 3 个 STALE topic 实测被 freshness 拒绝、无 stale 注入；未测文件缺失/损坏。 |
| DSH 重启/新会话 | 未验证 | 5.9 GUI 为一次性新会话，无重启复测。 |

## 7. 可复用资产与测试命令

资产：

- 回归集：`harness/queries.py`；held-out：`harness/queries_new.py`；运行器：`run_baseline.py` / `run_new.py`；分析：`analyze_20queries.py`。
- 运行器/分析器 SHA：
  - `ovclient.py` — `fa690f572bf8b998f4952881cee90106f3a5850e335ea529ea26ca0fbd024f92`
  - `queries.py` — `116dd26d21547f499c9ad4570bc129277ac882a1c9425d0d27f19c623c1b383c`
  - `queries_new.py` — `5fa93c056bfb20215f6f0c458cf8470ccb65871f23e981e44a9e9083e0c78214`
  - `run_baseline.py` — `cb0e567fc6eb7a71f60c01e15d00f92c150beaf0169da451cb663130d69d9067`
  - `run_new.py` — `13c7760ba8558184d11df70f30015033e0d22f7056e361e9b1cbaf14923be6c7`
  - `analyze_20queries.py` — `7ddcbe07d8a1ce2523fad5167cd6e7f3d4bcd7d561470af0988b30948e1aad29`
  - `build_registry.py` — `0ea35bf34dbec3a9e65e2465753fc9c4d3eb9445c28105ed119d40fa2abc122b`
  - `dump_new20_candidates.py` — `a0f029c678bbcd407cdfedd83fb1480704435ba70f843d8298ea9b21ec56606b`
- 结果：`results/analysis_20queries.json`、`results/new20_fresh_pool_v2.json`、`results/proxy_5_10_1_fresh*.json`、`results/baseline_5_9_1.json`。
- 证据：`D:/OpenVikingData/_work/p59-gui/gui20-results.json`、`D:/OpenVikingData/memory_ops/PHASE5_9_DEPLOYMENT_REPORT.md`。

命令（详见 JSON commands 字段）：

```bash
cd D:/OpenVikingData
# 启动测试实例（不要用于生产 1939）
venv/Scripts/python.exe -m recall_proxy --port 1941 --registry D:/OpenVikingData/_work/p510-recall/registry-fresh --log-dir D:/OpenVikingData/_work/p510-recall/logs-fixed-fresh --upstream http://127.0.0.1:1934
venv/Scripts/python.exe -m recall_proxy --port 1942 --registry D:/OpenVikingData/_work/p59-registry/registry --log-dir D:/OpenVikingData/_work/p510-recall/logs-fixed-old --upstream http://127.0.0.1:1934
venv/Scripts/python.exe -m recall_proxy --port 1943 --no-candidate-pool --registry D:/OpenVikingData/_work/p510-recall/registry-fresh --log-dir D:/OpenVikingData/_work/p510-recall/logs-ab-fresh --upstream http://127.0.0.1:1934
venv/Scripts/python.exe _work/p510-recall/harness/run_baseline.py --port 1941 --out _work/p510-recall/results/proxy_5_10_1_fresh.json
venv/Scripts/python.exe _work/p510-recall/harness/run_new.py --port 1941 --label new20_fresh_pool_v2 --out _work/p510-recall/results/new20_fresh_pool_v2.json
venv/Scripts/python.exe _work/p510-recall/harness/analyze_20queries.py
```

## 8. 仍未解决问题

1. 最终工作树（limit=400 + BM25 进程缓存 + 条件冲突）未完整复跑 20+20：最后一次全量 NEW_20 v2 仍是 32 投影上限的代码；之后仅 N11 单条 smoke（gold F146 命中，3930.5ms）。final code 的 fact_hit/strict 未实测。
2. 候选池把 topic 候选扩到 mode=list 全量（limit 400），依赖本地 Fact Registry V2；若生产 registry 与线上 topic 不同步，存在 registry_unknown 丢弃或权限边界误判风险，需 Reflex 复核。
3. 候选池增加约 0.8-1.0s 延迟（fresh 1217ms vs baseline 293ms；p95 2554 vs 370）；首请求 BM25 全量索引另约 0.97s（缓存编辑后未端到端计时）。
4. R20 只有 fresh registry + candidate pool 命中；旧 registry 下目标 topic stale 被正确拒绝。生产 registry 仍 332/9199、3 个 stale，未重建。
5. 六个 5.9 GUI 缺陷查询未逐条精确复现：GUI transcript 丢失，gui20-results.json 无当时注入 fact 明细；重建 R07/R11/R12/R15/R16/R17 以“目标 topic 任一 fact”宽松判定全通过，不能证明原期望具体 fact 已投递。
6. 回归 target_fact_hit 是目标 topic 下任一注入 fact 行（topic 级），不是 fact 级精确匹配；NEW_20 用预登记 gold fact，两者不可混用。
7. 未做 excluded 类别独立权限审计；仅验证输出无 recallExcludeUris 命中（所有跑分 excluded_injected=0）。
8. 未验证 DSH autoRecall=true 时最终模型回答质量；本阶段只到 proxy 注入文本层。

## 9. autoRecall 启用门槛建议

- 实测（停止前）：NEW_20 **fact_hit 15/20 = 75%**，**strict 12/20 = 60%**；门槛要求 fact_hit>=90%、strict>=85%。**未达到，不建议启用 autoRecall。**
- 推荐：Reflex 在独立实例/独立分支使用 fresh registry + candidate pool 完成 20 回归 + 20 held-out，再决定是否进入部署评审；G4/G5 由 Reflex 负责，不计为 memory_ops 失败。
- 部署建议：不要用当前工作树直接替换 live 1939；如部署，必须先补 (a) 最终代码完整 20+20，(b) 五类 fallback 实测，(c) 生产 registry 重建与 SHA 审计，(d) 延迟预算评审。

## 10. 证据路径与 SHA

| 资产 | 路径 | SHA256 |
|---|---|---|
| phase59_report | `D:/OpenVikingData/memory_ops/PHASE5_9_DEPLOYMENT_REPORT.md` | `4335c0f1b52a218d8da14fcd8f643616ac35536357dfe2f31defc5cf0d08b47a` |
| gui20_results | `D:/OpenVikingData/_work/p59-gui/gui20-results.json` | `d975a1fcfcd35b3c153b28d90e3970a6cb8f7ce141ba10fddf04b91c253443b1` |
| analysis_20queries | `D:/OpenVikingData/_work/p510-recall/results/analysis_20queries.json` | `1ea2412a1d809f03f1646243336d0402c8031cdeab0c0a3c05ad42ea90670922` |
| baseline_5_9_1_source | `D:/OpenVikingData/_work/p510-recall/baseline_src/` | (目录) |
| baseline_sha_list | `D:/OpenVikingData/_work/p510-recall/baseline_src/SHA256_5_9_1.txt` | `173e26735ab0e96e925b7665f2aed94063728b8082da075419477b088d026a69` |
| registry_fresh | `D:/OpenVikingData/_work/p510-recall/registry-fresh` | (目录) |
| registry_old | `D:/OpenVikingData/_work/p59-registry/registry` | (目录) |
| new20_v1 | `D:/OpenVikingData/_work/p510-recall/results/new20_fresh_pool.json` | `7673660218dabb4ee4ca1016517d15b01e308194c34317cf20d2d37485287d37` |
| new20_v2 | `D:/OpenVikingData/_work/p510-recall/results/new20_fresh_pool_v2.json` | `fb0d2e2d5e988d1ae59a2c51f0519c2e72cc300b62157f806b2d89f12e40d579` |
| regression_result_fresh | `D:/OpenVikingData/_work/p510-recall/results/proxy_5_10_1_fresh.json` | `d0c7ee270da28a07ad4476cca8d74c00686e4c1f2a7ea10545ce11982d754cf6` |
| regression_result_nopool | `D:/OpenVikingData/_work/p510-recall/results/proxy_5_10_1_fresh_nopool.json` | `3965ebf73dfb06711863cd060255af8d8a4aa751de0458087ece32d85bb9a459` |
| regression_result_old | `D:/OpenVikingData/_work/p510-recall/results/proxy_5_10_1_old.json` | `da8f84e6b704ab03c5e3d64f8927991480a5e2f39d50e20e2175b6d3cd50c923` |
| regression_result_baseline | `D:/OpenVikingData/_work/p510-recall/results/baseline_5_9_1.json` | `14e1c798d817ad91080c8e1ca89984255f4fce25a33e83a0d77414d7b1d285d9` |

代码 SHA（当前工作树）：

- `D:/OpenVikingData/recall_proxy/README.md` — `27e71ab54ca7b360b43f0da91cdbf233a877bda4f0a0bc24dcd3409b7c490dd7`
- `D:/OpenVikingData/recall_proxy/__init__.py` — `7dd4dfb0b9dd95ff0e8922f0db45dcc6b004b32967cf3847057949acf61c839f`
- `D:/OpenVikingData/recall_proxy/__main__.py` — `f3b8624b991230a7ce91982d2e15e184418c816893e852c9ca56903563591c66`
- `D:/OpenVikingData/recall_proxy/assembly.py` — `6a6b04fb7cade80b319834c4c437aef4868619fc38de11b35c29c5d68cbd15b2`
- `D:/OpenVikingData/recall_proxy/candidate_pool.py` — `4fff680d1bc96a879ab3a24475d5c8139e1b218ad928eb7dd7b949ab813a35fe`
- `D:/OpenVikingData/recall_proxy/config.py` — `80f91b484db0f65be63c77a23957bf3b364a5bfcec48984875cb89f9abfb73bf`
- `D:/OpenVikingData/recall_proxy/logging_util.py` — `12edbb2d2f784a0270f3a1586d844770d68db8c9fbbc27282d6320d4f48146e6`
- `D:/OpenVikingData/recall_proxy/projection.py` — `0fd37f44d38d02b2e1f8565a55fbc363a316a7ae2f815063a4640967cdd6e1af`
- `D:/OpenVikingData/recall_proxy/proxy.py` — `35d8a6d2de7db57ff9cba9fa23413638c818fb7512be961b0b3142aad20b65e9`
- `D:/OpenVikingData/recall_proxy/registry_view.py` — `25c75f149e417d639cd0d583f8029df502b4004bae175fa1467851906d4d957a`
- `D:/OpenVikingData/recall_proxy/upstream.py` — `8fa5323a5d5981d9b654b5913afa8f53bb8bb9bf489a60a76f30c2c3789a1bbc`
