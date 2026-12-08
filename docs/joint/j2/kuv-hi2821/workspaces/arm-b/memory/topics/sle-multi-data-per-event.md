# SLE 单事件多 DATA 交付（PHY 包络 vs 协议栈预算）
Schema-Version: topic-v1
Project: sparklink-eval
话题边界：覆盖 BS21E 真实 SLE PHY 上「一个连接事件内交付多个 255 B DATA」的实测、测量工具上限、链路加密/DLE/MTU 依赖、低时延档位与每事件 PDU 预算。别名：单时隙多 DATA、每事件包数、BURST 扫描、串口回显上限。状态：active。

## 用户报告的测量
- F001 [观察；用户报告，未独立核验] R3292A 实测 22.0 pkt/s、R3293A 12.1 pkt/s、R3294A 30.2 pkt/s；BURST=8（每 20 ms 提交 8 个 255 B）反而只交付 12.1 包/s，比 BURST=2 的 22.0 更差，最大簇 1。
- F002 [观察；用户报告，未独立核验] R3295A 关掉接收端 UART 回显后：接收端 896 帧 / 15.935 s = 56.2 pkt/s（此前 30.2）；首窗直方图 `[R3276] W n=64 ev=33 mx=8 h8=3`，出现 3 次「一个事件里 8 个 DATA」，簇内间隔 1–3 ms；平均仍 1.04 帧/事件。
- F003 [观察；用户报告，未独立核验] R3297A 同一次运行内按相位扫描提交量 K：K=1 → 320 帧/320 事件 = 1.00 帧/事件；K=2 → 256/256 = 1.00；K=4 → 64/64 = 1.00；K=8 → 192 帧/161 事件 = 1.19，最大簇 8。同期 API 接受的写数每相位约 500/s（+2,932 / +3,157 / +3,237 / +1,920），链路只交付 50–56/s ⇒ 约 90% 的写被接受但从未到达对端。
- F004 [观察；用户报告，未独立核验] R3298A/R3299A：把低时延档位从 `SLE_LOW_LATENCY_8K`(8000) 改成 1000 后 `rc=0`，但 255 B 稳态没变：1,088 帧 / 930 事件 = 1.17 帧/事件（直方图 798 个事件只有 1 帧，1 个事件 8 帧）。

## 配置与约束
- F005 [结论；用户报告，未独立核验] 链路从未加密：`sle_pair_remote_device()`（`sle_connection_manager.h:760`）在整个 demo 里调用次数为 0；因此 `ssapc_exchange_info_req(mtu 260)` 返回 `-2147459068` = 0x80006004 `ERRCODE_SSAP_INVALID_HANDLE`，`sle_set_data_len(251)` 返回 `-2147459062` = 0x8000600A `ERRCODE_SSAP_BEARER_NOT_ENCRYPTED`。
- F006 [结论；用户报告，未独立核验] 正确顺序：① 先配对并加密链路（`sle_pair_remote_device` + 等认证/加密完成事件）；② 加密后再做 DLE(251) + MTU(260)，让一条 255 B 消息成为一个 PDU（约 2.2 ms 空口）；③ 然后才谈每事件 PDU 预算。在①完成之前，任何 255 B 吞吐数字都不代表 PHY 能力。
- F007 [结论；用户报告，未独立核验] R3295A 配对成功后（`pair rc=0` → `exchange_info_cbk pair complete status:0`，MTU 协商到 300），`sle_set_data_len(251)` 才被接受（`dle ok`）。
- F008 [结论；用户报告，未独立核验] `sle_low_latency_set(..., SLE_LOW_LATENCY_8K)` 被栈拒绝，`rc=-2147459069` = 0x80006003（参数非法）；唯一被接受的档位 1K 没改变每事件预算。
- F009 [结论；用户报告，未独立核验] 静态：唯一把「每事件包数」改成 8 的是 `evt_task_gle_acb_low_latency_es_param_config`（`sb a5,91(a0)` 写 env+91=8），前提是 env+330==1；客户端从 R3279A 起把档位写成 8000，栈每次都拒（`[R3280] ll_set ... rate=8000 rc=-2147459069`）⇒ R3295A / R3297A 两轮采样全是在「低时延未开」状态下测的。

## 技术结论
- F010 [结论；用户报告，未独立核验] 1 Mbps 下 255 B 的空口时间是 255×8 bit ÷ 1 Mbps ≈ 2.04 ms，加前导/间隔约 2.2 ms，20 ms 里放 8–9 个是物理包络；此前报的 0.40 个/事件比它低约 20 倍，是实现被协议栈卡住，不是 PHY 能力。
- F011 [结论；用户报告，未独立核验] 测量工具上限：demo 写回调末尾把每个收到的载荷原样回显到接收端 UART（115200 波特），255 B 需 255×10/115200 ≈ 22 ms 串口时间，加厂商逐帧打印约 7 ms ⇒ 接收端被自己的控制台限制在 30–45 帧/秒，无论射频多快；R3292A/R3293A/R3294A 的数字测的全是这个串口上限。
- F012 [结论；用户报告，未独立核验] PHY 与链路能在单事件内送 8 个 255 B DATA（已观测，不再是推断）；稳态每事件预算约 1 个 PDU，受协议栈每事件 PDU 预算（env+91 / 低时延 ES 配置）限制。
- F013 [结论；用户报告，未独立核验] 剩余两个候选只能靠发送侧计数分开：① 发送栈每事件只放 1 个 ACL PDU，其余被静默丢弃；② 接收侧主控每事件只回调一次，PDU 到了但应用只数到 1 个。判据表：在 A 上数 `ssapc_write_cmd` / `gle_hci_internal_data_send` / `gle_hci_acl_data_send2tl` / QoS 释放四个边界，在 B 上数 `gle_hci_acb_data_recv` 与 SSAP 回调两个边界，同一次运行内比。
- F014 [结论；用户报告，未独立核验] 已撤回「22 包/秒是上限」的表述；证据 `evidence/R3293A/R3293A_P0_MTU_REFUSED.md`（提交 `4977e4ef`）、`evidence/R3295A/R3295A_P0_ECHO_CEILING.md`（提交 `96294060`）、`evidence/R3299A/R3299A_P0_LOW_LATENCY_RATE.md`（提交 `R3299A-P0`）。

## 待解问题
- F015 [待解问题] 每事件 8–9 个 255 B 的稳态尚未实现，当前 1.0–1.2；下一步做带事件锚点的双端计数（见 F013）。
- F016 [待解问题] 扫 1K/2K 两个可接受的低时延档位，看每事件预算是否变化。

<!-- MEMORY_FIELDS
{
  "project": "sparklink-eval",
  "topic": "sle-multi-data-per-event",
  "source_extraction_id": "c2688e0685184e15b3dda43e7f4e7b9a",
  "version": 1,
  "memory_type": "topics"
}
-->