# TX 描述符链与 40.8 ms 帧栅格（BS21E 测试模式 TX 路径）
Project: sparklink-eval

边界：测试模式 TX 路径中 TXPD 描述符链（word0 next 指针、word2 状态/帧计数、word4 语义）与帧发射节奏的实验结论。不含 RX 侧、不含 SLE 连接事件/ACB 模式。
别名：TXPD 链、CHAIN_WALK、word4 pacing、40.8 ms 栅格、单时隙多 DATA 可行性
状态：active

## 用户报告的测量
- F001 [观察；用户报告，未独立核验] R3185A-P1（2026-11-10）：新 arm 把 TXPD8.word0 从自指 `0x1CEC` 改为 `0x1D08`（接链到 TXPD9），TXPD9 复制七字后自指，只 push 一个环元素；串口显示 push 仅一次但两个描述符 word2 同时 `0x3108004C → 0x3208004C`，窗口增量 Δ=452 counts（R3184A 单描述符同窗口 401 counts，8 counts/ms ⇒ 56.5 ms vs 50.1 ms）。
- F002 [观察；用户报告，未独立核验] R3186A-P1（2026-11-10）：链扩到 4 个描述符（TXPD8→9→10→11，载荷槽 `0x1F0C/0x2010/0x2114/0x2218`），push 一次后轮询各 word2 首次变化时刻：`hit d1=34 d2=354 d3=681 d4=1008` counts，步进间隔 320/327/327 counts ≈ 40/41/41 ms；运行结束 J-Link 读终态四个 word2 全部停在 `0x3208004C`，无一到 `0x3308004C`。
- F003 [观察；用户报告，未独立核验] R3187A-P1（2026-11-10）：自指描述符 + push 前把 word4 从 `0x000A0000` 改为 `0x00010000`，记录 word2 每次跃迁：`tr1 t=356 v=3308004C`、`tr2 t=682 v=3408004C`、`tr3 t=1009 v=3508004C`、`tr4 t=1336 v=3608004C`、`tr5 t=1662 v=3708004C`、`tr6 t=1989 v=3808004C`，间隔 326/327/327/326/327 counts ≈ 40.8 ms/帧，与改 word4 前完全一致；6 帧后冻结（20 s 后仍 `0x38`）。

## 技术结论
- F004 [结论；用户报告，未独立核验] TXPD word0 是 next 链指针：R3185A-P0 由反汇编推断，R3185A-P1 运行时验证成立（该部分未被撤回）。
- F005 [结论；用户报告，未独立核验] 引擎接受一帧的观测量是 word2 = `0x3308004C`（RADIO_CONTRACT.md:302，R2389A；R3184A 单次 push 终态也是 `3308004C`，STATUS.md:6301）；`0x32xxxxxx` 只是中途态。
- F006 [结论；用户报告，未独立核验] R3186A_P1_CHAIN_STATE_STEP_4 = CONFIRMED_SCOPED：4 节点链被引擎逐一走一步，间隔 320/327/327 counts。
- F007 [结论；用户报告，未独立核验] R3186A_P1_CHAIN_ACCEPTED = REFUTED：终态全 `0x3208004C`，无一到 `0x3308004C`；R3186A_P1_SAME_SLOT_MULTI_DATA = REFUTED_FOR_CHAINING。与 RF_CORE_MANUAL §3.5.1 旧记录一致：裸触发必须自指，写下一槽 ⇒ 引擎停在发射前。
- F008 [结论；用户报告，未独立核验] 结论：靠“描述符接链 + 单次 push”做单时隙多 DATA 不通；链只在队列语义下被逐帧推进，步进节奏就是每帧约 40 ms。
- F009 [结论；用户报告，未独立核验] WORD4_IS_PACING = REFUTED：word4 高半字从 10 改成 1 后帧间隔不变（40.8 ms）。
- F010 [结论；用户报告，未独立核验] word2 高字节是帧计数器：首帧即 `0x33`（准入态），之后每帧 +0x01000000，共 6 帧后冻结；这反证链式实验里的 `0x3208004C` 是“未准入”中途态。
- F011 [结论；用户报告，未独立核验] 测试模式 TX 路径是“每 40.8 ms 一帧”的机器，与 push 次数、描述符链长度、word4 都无关；复现并加固既有记录：`ARCHITECTURE_FEASIBILITY.md:120` 最小 TX→TX 324 计、`:80` push 次数≠帧数、`bs21e_rf.h:434-437` 三种帧长同在 40.834 ms 栅格。
- F012 [结论；用户报告，未独立核验] 因此“多 push / 多描述符 / 改 word4 把多帧塞进一个时隙”这条路已被实验关掉；剩余两条路线：改栅格本身（目前无已知寄存器对应 1,306,718 ticks 常量），或改引擎模式（走厂商连接事件/ACB，看一个事件内多包是否原生）——属不可逆路线选择。

## 已取代的历史
- F013 [已取代] R3185A_P1_CHAIN_WALK = CONFIRMED_SCOPED 已 RETRACTED（R3186A-P1 推翻）：R3185A 证据文档顶部已加 RETRACTED 横幅，台账保留原文并标注。

## 待解问题
- F014 [待解问题] 下一轮候选靶子：① SED 窗口字段 `sed+160/+162`（已证软件可写、引擎可见，R1039/R1040），一个 slot 内能否出现多个窗口/多帧取决于与窗口掩码的组合；② “每窗只交付一帧”是否可改（RADIO_CONTRACT 记首窗约 190 计、`peak=1`）；③ TXPD word3/4/5 位语义（word4 已排除 pacing，word3/5 仍 UNKNOWN）。
- F015 [待解问题] 时隙边界证据仍缺：需把 452 counts 落到具体 slot（门铃/事件计数在 push 前后各采一次，或找 slot 定时器计数地址）；`PHY_TX_ON_AIR / MULTI_DATA_PER_SLOT = UNVERIFIED`。

## 交付物与门禁
- F016 [观察；用户报告，未独立核验] R3185A 交付：证据 `hi282x/evidence/R3185A/R3185A_P1_CHAIN2_RUN.md`、串口日志 `hi282x/output/_t/r3185a_boot_r3185a.log`、arm `hi282x/application/samples/modem_raw/arms/arm_r3185a.c`、`tools/burn_gate.py` 新增 `r3185a` 档位、命名空间 `@R3185A_CHAIN2_BUILD` 登记进 `tools/check_address_namespace.py`；提交 `6da6a9a7`（11 文件，+214/−3）。
- F017 [观察；用户报告，未独立核验] R3186A 交付：镜像 `hi282x/evidence/R3186A/BS21E_MODEMRAW-ROLE0-R3186A.fwpkg` sha256 `6c5bafcb…19b60e`；证据 `R3186A_P1_CHAIN4_RUN.md`；源码 `arm_r3186a.c`；命名空间 `@R3186A_CHAIN4_BUILD`；提交 `26b21706`。
- F018 [观察；用户报告，未独立核验] R3187A 交付：证据 `hi282x/evidence/R3187A/R3187A_P1_PACING_RUN.md`；命名空间 `@R3187A_W4_BUILD`（戳 `0x90183932`）已登记进门禁；提交 `edf0d520`。
- F019 [观察；用户报告，未独立核验] 戳地址更正：R3185A 为 `0x90183966`（原写 `0x901838E6`）、R3186A 为 `0x90183A5E`（原写 `0x901838DE`）。
- F020 [观察；用户报告，未独立核验] 门禁：R3185A 四道全绿（check_docs PASS、addresses checked 336 CHECK PASS、gate_value PASS(25 keys/6 docs)、gate_counts OK）；R3186A 337 条地址 CHECK PASS；R3187A 338 条地址 CHECK PASS。
- F021 [观察；用户报告，未独立核验] 事故与修复：用 Python 全量替换时把台账里 Windows 路径末尾反斜杠吃掉（`capture\` → `capture`），已 `git checkout` 还原三份文档后改用“读文件→追加”重做，diff 无历史行被改写。

<!-- MEMORY_FIELDS
{
  "project": "sparklink-eval",
  "topic": "tx-descriptor-chain-and-frame-pacing",
  "source_extraction_id": "a9ff52ca5b16495f81a52683af9ddef2",
  "version": 2,
  "memory_type": "topics"
}
-->