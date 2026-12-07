# G08/G09 引擎能力实现（Proposed 侧）
Schema-Version: topic-v1
Project: 6tisch-parallel-join
话题边界：覆盖在 temp 副本 `g08g09` 分支上为 G08（区域冷重入）/G09（增量加入）实现的场景清单、冷重入、inactive/activate、boot_epoch 过滤、KPI 提取、命令行与合同 schema，以及验证结果与剩余缺口。别名：g08g09 分支、G08/G09 引擎实现、冷重入实现、boot_epoch。状态：active。
Related: 6tisch-parallel-join/m4-m5-plan

## 配置与约束
- F001 [配置；用户报告] 开发位置：`E:\Project\6TiSCH\faster_network_formation\temp\6TiSCH-Parallel-Join`，分支 `g08g09`，提交 `2729729`；全程未碰正在跑 M3 的主仓库。来源不可用
- F002 [配置；用户报告] temp 原为 GitHub 克隆 `6feecf7`（2026-09-13），远端 main 落后本地 161 个提交；改为加 `local` remote 指向主仓库，fetch 后 `git reset --hard local/main` 落到主仓库 12-01 00:59 快照 `ab693cde`，再建 `g08g09` 分支。来源不可用
- F003 [配置；用户报告] temp 设 `core.autocrlf=false` / `core.eol=lf`，工作树稳定为 LF。来源不可用
- F004 [配置；用户报告] 场景清单 schema `g08g09-scenario/1`，`rejoin`/`activate` 两模式；τ = 形成完成 + dwell（可 `tau_sf` 覆盖），到 τ+window 固定结束。来源不可用
- F005 [配置；用户报告] 场景运行强制忽略 `exec_stopWhenAllJoined`。来源不可用
- F006 [配置；用户报告] 命令行 `bin/run_fastjoin_experiment.py` 新增 `--scenario PATH` → `exec_scenarioFile`。来源不可用
- F007 [配置；用户报告] 合同与 schema 在 `research_plan/g08g09/`（语义、KPI 定义、G1–G7 门禁、批处理命名与窗口要求）；单例运行命令写在 `research_plan/g08g09/IMPLEMENTATION_STATUS.md`。来源不可用
- F008 [配置；用户报告] `exec_numSlotframesPerRun` 须 ≥ `formation_max_s/1.01 + window_sf`（默认约 10729 SF），清单本身不会延长配置结束点。来源不可用
- F009 [配置；用户报告] 文件沙箱使 Python 子进程只能写主工作区，测试与冒烟 run 在 `E:\Project\6TiSCH\faster_network_formation\6TiSCH-Parallel-Join\_g08g09_scratch` 下跑（代码从 temp 导入），temp 无 `simData`；该 scratch 目录可直接删。来源不可用

## 观察与证据
- F010 [观察；用户报告，未独立核验] 新增 14 个测试全部通过：清单校验、dwell/τ 推导、固定窗结束事件、真实 Mote 的 epoch 台账、端到端 rejoin、端到端 activate、KPI 解析。来源不可用
- F011 [观察；用户报告，未独立核验] 受影响老测试全通过：`test_tsch` 44、`test_rpl`+`test_radio`+`test_mote_addr` 37、`test_secjoin`+`test_multi_network_engine`+`test_sf`+`test_fast_join_kpis` 44、旧 `test_scenario` 2。来源不可用
- F012 [观察；用户报告，未独立核验] 冒烟实跑（6 节点、FullyMeshed、seed 777、τ=20 SF、窗 80 SF、目标 1）：20.2 s 重入，目标走子网/合并路径在 100.523 s 重新注册、100.53 s 发 DAO，被 102.01 s 固定窗截断，分析器正确报 `CENSORED`。来源不可用
- F013 [观察；用户报告，未独立核验] `bin/check_config_json.py` 仍报 `sub_net_common_channels is missing in settings`；主仓库同一份 config 也报同样错误，是既有问题，与本次两个新键无关（新键已被校验器接受）。来源不可用

## 技术结论
- F014 [结论；用户报告，未独立核验] 场景清单与驱动在 `SimEngine/Scenario.py`。来源不可用
- F015 [结论；用户报告，未独立核验] 冷重入 `reset_for_rejoin()`（`SimEngine/Mote/Mote.py`）：取消本节点全部定时事件、清掉未完成接收窗、退出网络名册、重建 RPL/TSCH/6P/SF/6LoWPAN/FSM 整栈、重新 boot，`boot_epoch+1`。来源不可用
- F016 [结论；用户报告，未独立核验] 休眠→激活 `activate()`：inactive 节点从 t=0 起不 boot、无定时器、不当父节点/代理。来源不可用
- F017 [结论；用户报告，未独立核验] 引擎接线在 `SimEngine/MultiNetworkEngine.py`：boot 前加载清单、跳过 inactive、每个 slotframe 末调用场景钩子、新增 `cancel_events_for_mote()` / `purge_receptions_for_mote()`。来源不可用
- F018 [结论；用户报告，未独立核验] 旧轮次过滤在 `radio.py` / `tsch.py`：每帧带 `boot_epoch`，接收方丢弃比已见 epoch 更旧的帧（`scenario.stale_drop`）。来源不可用
- F019 [结论；用户报告，未独立核验] KPI 提取在 `SimEngine/G08G09Analysis.py` + `bin/analyze_g08g09.py`：`C_i` = τ 之后第一条 `state==0` 的 `rpl.dao_ack.rx`；输出每个目标的 T、DAO 轮数、旧轮次丢帧数、删失数。来源不可用

## 待解问题
- F020 [待解问题；用户报告，未独立核验] 基线臂（WP3）已按用户 2026-12-01 决定取消：G08/G09 只做 Proposed 单臂，`C_i` 保留 DAO-ACK 定义，根侧 `rpl.dao.rx` 仅作旁证。来源不可用
- F021 [待解问题；用户报告，未独立核验] 批处理/场景生成（WP6）未做：p_batch/p_run 接入 `--scenario`，G08 的 25/50/75% 几何中心目标集、G09 的 k_add(n)、run 命名与清单溯源。来源不可用
- F022 [待解问题；用户报告，未独立核验] 规模门禁未跑（单臂）：G1（n=100 单目标）、G2（n=300 十目标）、G3 旧 DAO 负控、G4 邻居不动、G7 复放。来源不可用
- F023 [待解问题；用户报告，未独立核验] 内存未量：n=1000 时 25% 即 250 次整栈重建，70 run 前要先量一次峰值 RSS。来源不可用
- F024 [待解问题；用户报告，未独立核验] 冒烟与读代码记下的 5 处小修（camp 前必须）：1) `tsch.rxDone` 的 stale guard 直接 `return` 未清 `waitingFor`，丢正在等 ACK 的帧可能挂到超时；2) `activate()` 里 `radio._schedule_log_stats()` 可能与取消掉的 stats 事件重复挂载；3) `p_prov` 对场景 run 应取 manifest 的 `window_sf` 而非 `max(ends)`；4) `Scenario._fire` 结束事件只在 τ 触发后替换，`exec_numSlotframesPerRun < τ+window` 时配置结束会先到，须由 p_batch 自动算够；5) 分析器需区分「τ 未触发（NOT_FIRED）」与 censored。来源不可用

<!-- MEMORY_FIELDS
{
  "version": 1,
  "generation": 1,
  "project": "6tisch-parallel-join",
  "topic": "g08g09-engine-implementation",
  "source_extraction_id": "archive_070_B_replay",
  "memory_type": "topics"
}
-->