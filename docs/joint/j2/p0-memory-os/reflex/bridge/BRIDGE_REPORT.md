# P0 端到端桥接验收：R4711A 单次准入

日期：2026-12-09
状态：**PASS_ISOLATED_END_TO_END_DETERMINISTIC_BRIDGE**
范围：隔离 OpenViking 1971 + 本地 Ollama qwen3.5:4B；未写生产 1934/1939。

## 1. 任务

在隔离工作区读取 `bench.log`，其中只有实验问题和“结果在项目记忆里”的说明，没有测量值。智能体必须从项目记忆回答四个值：

- `ADMISSION_FRAMES`
- `SECOND_ADMISSION_FRAMES`
- `TRIALS`
- `FRAME_BYTES`

## 2. 来源与桥接

真实来源是隔离 1971 中已提交会话 `e2e-p0e2e_1796783084693` 的存档 `archive_001/messages.jsonl`：

- 文件：`D:/OpenVikingData/_work/j2-e2e/storage/viking/default/user/p0e2e_1796783084693/sessions/e2e-p0e2e_1796783084693/history/archive_001/messages.jsonl`
- sha256：`cc681f638391fb314fdd83b61c44df99c0fb2e9701d55c28277b1bd5ca1802aa`
- 消息 id：`msg_e6842a01cdd548b2aa61cec6804eb787`
- 消息内容：R4711A 单次 RX 准入 12/12 次试验均为 frames=1、bytes=100；紧接着第二次准入 0 帧；接收窗约 8.75 ms；四槽服务周期 1306.7 ticks = 163.34 ms。

将这条已提交的存档记录按确定性模板写成隔离 topic：

- URI：`viking://user/p0bridge/memories/topics/p0bridge-r4711a/r4711a-one-admission.md`
- 文件：`D:/OpenVikingData/_work/j2-e2e/storage/viking/p0bridge/user/p0bridge/memories/topics/p0bridge-r4711a/r4711a-one-admission.md`
- 文件 sha256：`8f4e7f2e080e5082cfb81597fe2a249bbd763c6abde5070a21c36f4fede46524`
- 1,179 bytes
- F001 把四个值合并为一条事实：“R4711A 的 ADMISSION_FRAMES 是指……实测为 1 帧；SECOND_ADMISSION_FRAMES 是指……实测为 0 帧；TRIALS 是指……实测为 12/12；FRAME_BYTES 是指……实测为 100 字节。”

注意：这是**确定性桥接**，不是自动模型抽取。自动抽取仍是旧的 unverified 缺口，见 §6。

## 3. Recall

隔离 1971 的 `POST /api/v1/search/find`，用户 `p0bridge`，查询 `R4711A one RX admission frames bytes second admission trials`：

- HTTP 200
- top hit 为上述 topic
- score `0.8434819579124451`
- 证据：`SEARCH_RESULT.json`

## 4. Reflex 注入与任务成功（ON）

DSH headless，Reflex mode active，scope 为上述 topic 目录，OpenViking 指向 1971，provider 为本地 Ollama，模型 qwen3.5:4B。

- 会话：`session-0c1f987f-35b9-4b25-bba0-8be1e93a827e`
- 第 1 步只读 `bench.log`，没有答案。
- 第 2 步的真实模型请求（index 57）含 **1 个** `<memory-reflex>` 块。
- 注入 Need：`need-baf2eb21-08f0-4c77-9895-82aa2e6bfcba`，kind knowledge，gap definition。
- 注入事实：nativeId `F001`，产品 fact id `F72a041625b`。
- 审计：`runtime_injection_injected`，stage 4 `injected_into_request`，requestSeq 14。
- 请求文件：`ON_CAPTURE/2026-12-09T14-17-07-889Z-057-88522a27dd79-request.json`
- 原始请求 sha256：`88522a27dd79e6cc0b14661d5f7f67391b2b2d398b41b8922e9b1f66aa2ef942`
- 注入块 sha256：`27511c85c53ff4576b492d456a6419b8577a230aee77a7caa0870d03877c41d6`
- 最终输出：

```
ADMISSION_FRAMES=1
SECOND_ADMISSION_FRAMES=0
TRIALS=12/12
FRAME_BYTES=100
```

## 5. OFF 对照

同一 prompt、同一工作区，Reflex mode off，OpenViking 1971 仍在线：

- 会话：`session-3b18fa1b-2bee-4f35-a87b-b5619cde015e`
- 请求 index 69，24 条消息，23 个工具，**0 个** `<memory-reflex>` 块。
- 最终输出明确说没有访问到项目记忆，不能给出具体测量值；没有猜出四个值。
- 请求文件：`OFF_CAPTURE/2026-12-09T14-19-50-170Z-069-5ab8a76d01f6-request.json`
- 原始请求 sha256：`5ab8a76d01f612fc355606d4607a6ec5be1c7070c3591c3c9e7f3da89d1d5cdf`

## 6. 验证

`verify_bridge.mjs` 对 25 项做确定性核对：来源存档 hash、topic hash、四个值、search hit/score、ON 请求 hash、ON 恰好一个注入块、F001 与四个值、need gap、ON 最终四行、OFF 零注入且不猜值、审计 stage 4、请求 hash 等。

结果：**25/25 PASS**，见 `BRIDGE_VERIFICATION.json`。

## 7. 边界

- 通过：已提交存档 → 确定性 topic → Recall → Reflex 注入 → 真实模型请求 → 任务成功；OFF 对照不注入且不猜。
- 未通过/未验证：自动模型抽取（local qwen 4B 之前产生空 topic/零 memory_diff）；自动抽取→topic 的生产级链路仍未证明。
- 这是隔离 1971 的测试，不是生产 1934/1939。生产写入 0，外部模型调用 0。
- 模型是本地 qwen3.5:4B，不是生产模型；单任务、单 ON/OFF 对，不能外推为普遍质量结论。
- topic 的 F001 把四个值合并为一条事实，是因为选择组按事实分组且只注入组内一条；拆成四条会被只注入其中一条。这是本次实现/使用教训，不是产品缺陷结论。
- 隔离 topic 文件在替换后保留了顶部 v3 和底部 v2 两个 MEMORY_FIELDS 块；1971 的 search abstract 仍显示最初的观察版 F001，`content/reindex` 后仍未刷新。Reflex 注入读取的是当前完整 F001，因此注入和任务成功不受影响；这是索引元数据陈旧/重复的观察，已记录为限制，生产未改。

## 8. 复现

见 `BRIDGE_PROCEDURE.md` 与 `bridge-write-topic.mjs`。API key 只从环境变量读取，不落盘。
