# BS21E 测试模式发射吞吐上限（R3451A–R3455A）
Schema-Version: topic-v1
Project: sparklink-eval

话题边界：在 BS21E 测试模式（modem_raw arm）裸 PHY 通路上测得的发射吞吐上限、rate 码档位、冻结定律、空口时长模型、data_len 上限与最优点选择，以及对照 WS63 官方样例的比值。别名：5.44 Mbit/s、2666 fps、rate=3、冻结定律、T_air 模型、R3455A 吞吐。状态：active。

## 用户报告的测量
- F001 [观察；用户报告，未独立核验] R3455A 30 s 连续发射：2,666.7 frame/s × 255 B = 5.4401 Mbit/s（664.1 KB/s），共 80,001 帧 / 20.4 MB，逐窗 2,667 fps 不掉速，帧间隔 2.98–2.99 计 ≈ 373 µs；证据 `hi282x/evidence/R3455A/R3455A_P0_THROUGHPUT.md`（含 30 s 原始 UART、脚本副本、镜像 sha256）。来源不可用。
- F002 [观察；用户报告，未独立核验] 对照 WS63 官方高吞吐样例（自报 3,579,294.40 bps，4M PHY + MCS10 + 1200 B/包 + 流控）：该裸 PHY 通路是它的 1.52 倍，且不含协议栈/ACK/重传开销。来源不可用。
- F003 [观察；用户报告，未独立核验] 11 个候选字段（polar、phy 码 5/6/7、pilot 0–2、format 0/1/3）没有一个能把 255 B 压进 250 µs。来源不可用。

## 技术结论
- F004 [结论；用户报告，未独立核验] rate 码（`env[61]` → TXPD[+18] bits[1:0]）是真速率档：同一几何下 rate=0/1/2 全部“发 1 帧后冻结”，rate=3 持续 2,667 fps。来源不可用。
- F005 [结论；用户报告，未独立核验] 此前记录的“4.080 Mbit/s 上限”实为 rate=2 档上限；换 rate=3 提高 33%。来源不可用。
- F006 [结论；用户报告，未独立核验] 冻结定律：`T_air(L) > units×125 µs` 就只发 1 帧，计数器停在 `0x0100004C`，且楔死到本次 boot 结束。来源不可用。
- F007 [结论；用户报告，未独立核验] 空口时长模型 `T_air(L) = A + L·8/R`，拟合得 `A ∈ (62,124] µs`、`R ≥ 8.13 Mbit/s`（每帧约 0.1 ms 固定开销）；属拟合结论。来源不可用。
- F008 [结论；用户报告，未独立核验] data_len 硬上限 255 B：len=512/1023 时 `start` 直接返回 `0xFFFFFFFF`，不发。来源不可用。
- F009 [假设；未验证] 间隔量化 125 µs 是那 33% 损耗的唯一来源：255 B 需要 ~313–375 µs，只能选 375 µs 档（由 F007 模型推断）。来源不可用。
- F010 [结论；用户报告，未独立核验] 该测试模式网格上的最优点为 `rate=3 / phy=4 / 255 B / units=3`；再快只能改走 ACB/GLE 栈（MCS10 + 自适应），已登记 UNK-R3451-01/03。来源不可用。

## 配置与约束
- F011 [配置；用户报告] 测试程序 `hi282x/application/samples/modem_raw/arms/arm_r3451a.c` 参数化 `UNITS/PHY/RATE/LEN/POLAR/PILOT/FORMAT/WINS`，默认即最优档。来源不可用。
- F012 [配置；用户报告] 一键复现脚本 `hi282x/output/_t/r3455a_run.ps1`：build → 归档 sha256 → `burn_bg --verify` → 45 s 监听 → 逐窗分析。来源不可用。
- F013 [配置；用户报告] 文档落点：STATUS.md 新增 R3451A–R3455A 五节、台账同名轮次、TX_EVIDENCE_SUMMARY 速率表、UNKNOWNS 四条、RF_CORE_MANUAL §17.14 机制；门禁 43 passed / 0 failed；提交 `5ee8ce35`（+ `3cfd3fdb` 更新 GOAL.md）。来源不可用。

## 待解问题
- F014 [待解问题] 板 B 的 8 槽描述符环在 2,667 fps 下必然限幅（UNK-R3449A-04），要空口计量该速率须先改 B 侧接收环。来源不可用。
- F015 [待解问题] 本轮两次 chatgpt-web-consult 均失败：chatgpt.com 卡在 Cloudflare “Just a moment...”，桌面已锁无法过挑战；问题文件 `output/_t/r3451a_consult_q.md` 已写好，失败记录写入 STATUS；因每条结论均由单 boot 单变量计数器直接给出、无不可逆分叉，按规则自决继续。来源不可用。

<!-- MEMORY_FIELDS
{
  "project": "sparklink-eval",
  "topic": "test-mode-tx-throughput-limit",
  "source_extraction_id": "f710cf7d4de14785997fb6ea2de8cd99",
  "version": 1,
  "memory_type": "topics"
}
-->