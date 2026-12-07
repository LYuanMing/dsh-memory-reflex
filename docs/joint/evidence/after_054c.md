# OpenViking 免费 VLM 模型可用性
Schema-Version: topic-v1
Project: openviking
话题边界：OpenCode (opencode.ai) 平台当前可用的免费 VLM 模型及其调用限制、性能表现与使用策略。别名：opencode 免费模型、远程 VLM 选型。状态：active。
## 用户报告的测量
- F001 [观察；用户报告，未独立核验] 2026-12-02 用户询问 OpenRouter 和 OpenCode 平台有哪些免费模型可用，并提到似乎已给 OpenViking 换了 VLM 模型。来源不可用。
- F001a [配置；用户报告] 2026-12-02 用户报告 DSH 配置了几个 OpenCode API key 和一个 OpenRouter API key。来源不可用。
- F002 [观察；用户报告，未独立核验] 2026-12-02 用户报告两个 key 的 zen/v1 免费额度池耗尽（429 FreeUsageLimitError，周/月窗口翻篇，预计重置 12-07 07:20 或 12-13 21:00）；开启“允许训练数据”后 zen/v1 该批免费模型仍为 429。来源不可用。
- F003 [观察；用户报告，未独立核验] 本地模型 `qwen3.5:4b` 上下文仅 32k、生成速度约 5–7 tok/s/槽（双槽并发），全量重提需约 150 小时。来源不可用。
- F004 [观察；用户报告，未独立核验] 远程 deepseek-flash 在 11-29 会话中表现优于本地模型，单次 commit 耗时约 6 分钟，批量处理效率更高。来源不可用。
- F008 [观察；用户报告，未独立核验] 本地全量重提（30,309 条消息）按每批≤20 条/6000 token 策略需约 1,500 次 commit。来源不可用。
- F009 [观察；用户报告，未独立核验] 远程 deepseek-flash 在 11-29 会话中处理 31,028 条消息仅用 61 分钟，效率显著高于本地。来源不可用。
- F015 [观察；用户报告；未独立核验] 2026-12-02 两个账号开启“允许训练数据”后，`iceman-contributor-free`（`zen/go/v1`）两个 key 均返回 200 OK，3–4 s 返回 “pong”。来源不可用。
- F016 [观察；用户报告；未独立核验] 2026-12-02 `beam-contributor`（`zen/go/v1`）两个 key 均返回 403 RegionError（国内不可用）。来源不可用。
- F017 [观察；用户报告；未独立核验] 2026-12-02 `muse-spark-1.2/1.3-contributor`（`zen/go/v1`）返回 403 RegionError，且为非零价模型。来源不可用。
- F018 [观察；用户报告；未独立核验] 2026-12-02 开启训练开关后，`zen/v1` 免费模型 `nemotron-3.5-super-vl-free`、`hy4-flash-free`、`mimo-v2.6-flash-free`、`deepseek-v4.1-flash-free`、`iceman-free`、`flint-40b-free`、`nemotron-3.5-lightning-free`、`seaglass-alpha-free` 仍返回 429 `FreeUsageLimitError`。来源不可用。
- F019 [观察；用户报告；未独立核验] `iceman-contributor-free` 能力实测：`tool_calls` 正常（`finish_reason:"tool_calls"`），20k token 提示词预填充数秒完成，输出约 40 tok/s；本地 4B 在 32k 下约 6 tok/s。来源不可用。
- F020 [观察；用户报告；未独立核验] `iceman-contributor-free` 请求缺少 `x-opencode-session` 头时返回 400 MissingSessionID。来源不可用。
- F021 [观察；用户报告；未独立核验] 初始 `max_tokens: 4096` 导致抽取输出截断（`finish_reason='length'`），提高到 16384 后恢复。来源不可用。
- F022 [观察；用户报告；未独立核验] 切换到 `iceman-contributor-free` 后，此前“prompt 太长”失败归档现 15–45 s/个完成（本地 32k 约 6 分钟），并成功产出 memory_write。来源不可用。
- F023 [观察；用户报告；未独立核验] 2026-12-02 后台重提任务：83 个失败归档 / 30,478 条消息，每批 60 条，断点续跑状态文件 `resubmit_local_state.json`，日志 `D:/OpenVikingData/_work/resubmit_local.log`；报告时 6 个归档完成、0 失败，估算全量约 4–6 小时。来源不可用。
- F027 [观察；用户报告，未独立核验] 2026-12-02 用户报告远程模型限额已用尽，要求将 VLM 切回本地模型。来源不可用。

## 配置与约束
- F006 [配置；用户报告；已取代] 历史配置：`ov.conf` VLM 曾切换为 `provider: openai`、`model: iceman-contributor-free`、`api_base: https://opencode.ai/zen/go/v1`、`extra_headers: x-opencode-session`；本地 32k 参数保留在 `_local_*` 字段，可切回。后续 2026-12-02 曾切回本地模型（见 F029），再后 assistant 报告又为 iceman 配置（见 F037）。来源不可用。
- F024 [配置；用户报告；已取代] 历史配置：`ov.conf` 中 `max_tokens` 曾从 4096 提高到 16384，以避免抽取输出截断。后续 2026-12-02 切回本地模型时调整为 2048，见 F029。来源不可用。
- F028 [决策；用户报告] 2026-12-02 用户要求将 VLM 切回本地模型时不要删除密钥。来源不可用。
- F029 [配置；assistant报告，未独立核验；已取代] 2026-12-02 assistant 报告 `ov.conf` VLM 从 `openai + https://opencode.ai/zen/go/v1 + deepseek-v4.1-flash` 改为 `litellm + ollama/qwen3.5:4b + http://localhost:11434`；`max_tokens` 16384→2048、`timeout` 300→900、`max_retries` 2→1、`extra_request_body {num_ctx:16384, think:false}`。后续 2026-12-02 assistant 报告 ov.conf 已为 iceman-contributor-free（见 F037）。来源不可用。
- F030 [配置；assistant报告，未独立核验] 2026-12-02 assistant 报告密钥原样保留：`api_key` 仍为 `oc_sk_6ec4…`（本地调用时被 Ollama 忽略），`_api_key_previous` 的 `oc_sk_98e7…` 也在；远程 model/base/max_tokens/reasoning_effort/extra_headers 另存到 `_remote_*` 键，切回去只需把值搬回原位。来源不可用。
- F031 [配置；assistant报告，未独立核验] 2026-12-02 assistant 报告 `semantic` 同步降到本地档（12000/14000/25/2000），以避免 30000 字符文件正文在 16k 上下文中被截断。来源不可用。
- F037 [配置；Agent执行报告] 2026-12-02 assistant 报告 `D:/OpenVikingData/ov.conf` 当前 vlm：provider=openai、model=iceman-contributor-free、api_base=https://opencode.ai/zen/go/v1、max_tokens=16384、reasoning_effort 未设置（与 F029 本地配置状态不同，属后续状态）。来源：会话 M1-M3。〈证据：M1.P0,M2.P0,M3.P0〉

## 观察与证据
- F032 [观察；assistant报告，未独立核验] 2026-12-02 assistant 报告重启与验证：杀旧 `run_ov_server.py` 进程后带 `USERPROFILE` 等环境变量重启，`/health` 返回 `ok v0.5.3`；日志确认 `LiteLLM completion() model= qwen3.5:4b; provider = ollama`。来源不可用。
- F033 [观察；assistant报告，未独立核验] 2026-12-02 assistant 报告 Ollama 侧 `qwen3.5:4b` 加载为 `ctx=16384`、占 3.75 GB VRAM（bge-m3-8k 同时 resident）。来源不可用。
- F034 [观察；assistant报告，未独立核验] 2026-12-02 assistant 报告端到端探针：建单文件目录触发 `reindex`，82 秒生成 `.abstract.md` / `.overview.md`，中文摘要与导航质量正常；探针目录已删干净。来源不可用。
- F035 [观察；assistant报告，未独立核验] 2026-12-02 assistant 报告 Ollama 中还有 `qwen3.5:4b-32k`（num_ctx 32768）和 `qwen3.5:4b-128k`（131072）变体；本次选择基础 `qwen3.5:4b` 以匹配 `start-ollama-igpu.cmd` 的 `OLLAMA_CONTEXT_LENGTH=16384` 和 `NUM_PARALLEL=2`，避免 32k×2 槽位占用显存。来源不可用。
- F038 [观察；Agent执行报告] 2026-12-02 assistant 报告 ov.conf 的 api_key 与 DSH 中 3 个 OpenCode key 哈希均不匹配（第 4 个账号 key）；该 key 周额度耗尽（429 weekly，约 4d10h 后重置），仅免费模型可用。来源：会话 M3。〈证据：M3.P0〉
- F039 [观察；Agent执行报告] 2026-12-02 assistant 报告 3 个 OpenCode key 状态：OPENCODE_GO_API_KEY 周额度耗尽（剩余约 4d10h）；OPENCODE_GO_2_API_KEY 正常（flash/pro 200）；OPENCODE_API_KEY 月额度耗尽（剩余约 11d）。来源：会话 M4-M6。〈证据：M4.P0,M5.P0,M6.P0〉
- F040 [观察；Agent执行报告] 2026-12-02 assistant 报告 GO_2 key 上实测 zen 模型：deepseek-v4.1-flash 200/4.9s JSON正常；deepseek-v4-pro 200/3.2s；glm-5.3-flash 200/3.9s JSON正常；qwen3.8-flash 200/5.1s JSON正常；kimi-k3 200/4.9s JSON正常；minimax-m3.1-flash 200/3.1s JSON正常；hy3 200/2.9s；muse-spark-1.3-contributor 400（该 key 未开允许数据训练）；iceman-contributor-free 在 GO_2 上 400、在 GO 与 live key 上 200。来源：会话 M6-M9。〈证据：M6.P0,M7.P0,M8.P0,M9.P0〉
- F042 [观察；Agent执行报告] 2026-12-02 assistant 报告 OpenRouter 免费模型 13 个（含 openrouter/free、nvidia nemotron 系列、gemma-4、ernie-5.5-flash-preview、scaledown/toolcall、liquid/lfm-3-1.7b、recursive/flint-v1.0 等；lyria-3 为音频不适合判定）；实测 openrouter/free 200/18.7s、nemotron-3.5-super-vl:free 200/7.6s 可出合法 JSON；gemma-4-31b:free 与 ernie-5.5-flash:free 当时返回 provider 429。来源：会话 M11-M12。〈证据：M11.P0,M12.P0〉
- F043 [观察；Agent执行报告] 2026-12-02 assistant 报告 iceman-contributor-free 在 16384 预算下简单 JSON 快且干净（17 completion tokens），但长结构化 prompt 仍可能把预算烧在 reasoning 上；判定类批量任务不如 flash 稳。来源：会话 M15。〈证据：M15.P0〉

## 技术结论
- F011 [结论；用户报告，未独立核验] 本地模型受限于上下文窗口与生成速度，不适合长时间连续批量处理；远程模型在可用时效率更高。来源不可用。
- F025 [结论；用户报告，未独立核验；已取代] 历史结论：2026-12-02 曾报告当前唯一用户报告可用的免费模型为 `iceman-contributor-free`（262k 上下文、支持 tools、$0 不限量、无视觉）；OpenViking 抽取流程需要 tools 与长上下文，视觉非必需。后续远程限额耗尽，已切回本地 `ollama/qwen3.5:4b`，见 F027/F029。来源不可用。
- F013 [结论；用户报告，未独立核验] beam 系列受地区封锁（`beam-contributor` 返回 403 RegionError），国内不可用。来源不可用。
- F036 [结论；assistant报告，未独立核验] 2026-12-02 assistant 报告切换过程、实测数据、回切方法已追加到 `D:/OpenVikingData/vlm-api-key-switch.md`；远程参数保留在 `_remote_*` 键，切回远程只需搬回原位。来源不可用。
- F041 [结论；Agent技术推断] zen 无按模型“免费”标记，额度按账号套餐计算；“免费”实际等于 contributor/free 模型 + 套餐剩余额度。来源：会话 M10。〈证据：M10.P0〉

## 决策与理由
- F044 [决策；用户决定] 2026-12-02 用户决定使用 OpenRouter 的 free 模型或 iceman；原因是前两天搞这个把 OpenCode 周额度花完了。来源：会话 M17。〈证据：M17.P0〉

## 已取代的历史
- F005 [结论；用户报告，未独立核验；已取代] 历史状态：2026-12-02 早期报告两个 key 周/月窗口均耗尽，预计重置 12-07 07:20（周）或 12-13 21:00（月）；后续开启训练数据后 `iceman-contributor-free` 可用，见 F015/F025。来源不可用。
- F026 [配置；用户报告；已取代] 历史配置：`ov.conf` 中 `vlm.model` 曾切换为 `ollama/qwen3.5:4b-32k`，`num_ctx: 32768`；后续已切换为 `iceman-contributor-free`，见 F006；2026-12-02 再次切回本地 `ollama/qwen3.5:4b`（`num_ctx:16384`），见 F029。来源不可用。
- F007 [结论；用户报告，未独立核验；已取代] 历史策略：等待额度恢复后切换回 deepseek-flash；后续已切换为 `iceman-contributor-free`，见 F006。来源不可用。
- F010 [决策；用户报告；已取代] 历史决策：因免费额度耗尽等待 12-07 后切换回 deepseek-flash 全量重提；后续改用 `iceman-contributor-free` 并重跑失败归档，见 F006/F022/F023。来源不可用。
- F012 [结论；用户报告，未独立核验；已取代] 历史建议：优先使用远程免费模型进行大规模数据重提，待额度恢复后执行全量更新；当前已采用 `iceman-contributor-free` 执行失败归档重提，见 F023。来源不可用。
- F014 [配置；用户报告；已取代] 历史状态：2026-12-02 用户报告已开启两个账号“允许训练数据”，`iceman-contributor-free` 可用性待确认；后续已确认可用，见 F015。来源不可用。

<!-- MEMORY_FIELDS
{
  "project": "openviking",
  "topic": "opencode-vlm-models",
  "source_extraction_id": "01d2affedd7742989d4a28cef607f8e9",
  "version": 2,
  "generation": 1,
  "memory_type": "topics"
}
-->