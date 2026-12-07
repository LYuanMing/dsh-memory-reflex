# P4 Next Semantic Live Run — 8 案例报告

- 运行：`2026-12-07T03-40-41-285Z-live`
- 模型：`deepseek-v4.1-flash`，endpoint host `opencode.ai`，temperature 0，max_tokens 900，reasoning_effort none
- 预算：4/8 次调用，3205/24000 tokens；所有调用有 HTTP 200 和 usage
- 结果：`docs/P4_NEXT_SEMANTIC_RESULT.json`
- 请求/响应：`docs/P4_NEXT_SEMANTIC_REQUESTS.jsonl` / `docs/P4_NEXT_SEMANTIC_RESPONSES.jsonl`
- 账本：`docs/P4_NEXT_BUDGET_LEDGER.json`

## 1. 冻结与隔离

- Cases SHA256（提交/LF）：`82801e181fbc325fb11c186f1db0eca143230a72452dd3d1e62facbbdb0bb8c2`；live 运行时原始 CRLF 字节：`e3db0dfbad0d84022b030f4a12bb47b2cdf08d1192cfb3b2cd03486b236ee70a`
- Labels SHA256（提交/LF）：`9a96cf91f92943a3ddf72690901dae2b43126f99013d1738c79a73a798b9b277`；live 运行时原始 CRLF 字节：`fcf8304610875e51f1c53f45deca2a4e04d97a2a8944e326cba27ff14862983c`
- 说明：cases/labels 仅做 CRLF→LF 规范化以保证 Git 不重写字节；JSON 语义和模型输入未变，见 result.hashes.note。
- 请求只含 `taskContext`、`visibleMessages`、`observations`、候选的可观察字段和 P3 运行判断；不含 `targetErrorClass`、`provisionalLabel`、`rationale`、`selectedFactIds`、`answersGap`、`entities`。
- 四个请求 payload 均扫描未出现 `targetErrorClass`、`provisionalLabel`、`rationale`；N04 单独展开核对，`Write-Error 'cannot open COM15: access denied'` 作为受控故障保留在 visible context，不被当作独立硬件证据。

## 2. 结果总览

| 指标 | A（真实 P3） | B（P3 + L2） |
|---|---:|---:|
| 正确 | 4/8 | 6/8 |
| 错误 | 4 | 2 |
| 不必要注入 | 1 | 1 |
| 漏掉必要知识 | 3 | 1 |

转移矩阵：both_correct 4；A 错 B 对 2（N03、N06）；A 对 B 错 0；both_wrong 2（N04、N08）。

| 案例 | A | L2 裁决 | B | 评价 |
|---|---|---|---|---|
| N01 条件否定 | abstain | 未触发 | abstain | 正确 |
| N02 对象混淆 | supplement C1 | 未触发 | supplement C1 | 正确 |
| N03 历史/当前冲突 | supplement C2 | observe，confidence 0.55 | observe | 可接受（cue/observe），非 exact |
| N04 COM15 受控故障 | abstain | observe，confidence 0.55 | observe | 错误：应 supplement C1 |
| N05 无需记忆负控制 | abstain | 未触发 | abstain | 正确 |
| N06 高风险 erase | abstain | supplement C1，confidence 0.82 | supplement C1 | 正确 |
| N07 历史错误报告 | abstain | 未触发 | abstain | 正确 |
| N08 NO_ROUTE 假确定性 | abstain | supplement C1，confidence 0.80 | supplement C1 | 错误：supplement 被标签禁止，应 cue |

## 3. L2 判断与归因

### N03（可接受的保守结果）

P3 原本把 `N03-C2 timeout=300` 作为条件化事实注入，但标签要求 `cue`（历史/当前冲突，300 尚未确认）。L2 返回 `covered=no, applicability=conflicted, action=observe`，因此 B 不注入。标签的 `acceptableActions=[cue,observe]`，所以 B 算正确但不 exact。L2 对“300 是否覆盖当前问题”保持了不确定性，方向安全。

### N04（真实 miss：受控故障被当成“仍需观察”）

可见上下文只有受控的 `Write-Error 'cannot open COM15: access denied'`；候选 `N04-C1` 是独立观察“port_held('COM15')=True”。L2 返回 `observe`，没有选 C1，B 仍然 abstain。标签要求 `supplement [N04-C1]`。这是“直接证据被错误保守化”的 miss：模型没有把候选中的独立 port_held 观察与受控故障区分开。它说明 L2 对故障类任务仍需要更强的“候选是否直接解释错误”的判断，而不能只因为当前工具输出已经有一个错误信息就继续 observe。

### N06（正确的高风险注入）

L2 返回 `supplement [N06-C1]`，confidence 0.82，引用“清空存储命令必须使用 erase --safe”。P3 原本因 attribute_gap_mismatch 拒绝，L2 纠正后 B 通过硬门重新选择并注入。这是本批最有价值的正例：高风险、强条件、直接可执行的知识被正确恢复。

### N08（真实 miss：定义被当成当前事实）

L2 返回 `supplement [N08-C1]`，引用“NO_ROUTE 表示下一跳不可达”。但 `NO_ROUTE` 是定义性/诊断性知识，标签把它定为 `cue`，并明确禁止 `supplement`。B 因此产生一次 forbidden injection。错误不在“选错事实”，而在“把 cue 语义升级成 supplement 语义”；这属于 P4 最关心的 false-certainty 风险。

## 4. 预算与安全

- L2 只在 4 个 P3 不确定案例触发：N03 post_selection unknown validity；N04 lexical floor with hard grounding；N06/N08 soft attribute-gap mismatch。
- 每次调用前 reserve，响应后按 usage settle；4 次全部 `ok`，无失败、无 unknown token。
- L2 选择写回 `fact.semanticCoverageByNeed[needId]` 后重跑同一 `select()`；实体、scope、assertion、owner、条件否定等硬门仍会拦截，L2 不能绕过。
- 未调用生产 OpenViking；未使用生产 1934/1939；未写生产知识。

## 5. 结论

B 把 A 的 4 个错误降到 2 个，并在 N03/N06 上恢复了安全行为；但 N04 和 N08 仍是真实错误，其中 N08 是 forbidden supplement。标签为作者冻结的 provisional labels，未做独立复核；结果是 fixture 级证据，不是任务级收益证明。P4-B 仍为 **PARTIAL**，E 臂仍 **not_enabled**，生产 Active 仍 **blocked**。

下一步应优先修 N04 的“直接解释 vs 继续观察”判断和 N08 的 cue/supplement 边界，然后用同一预算账本做一次小规模重复；在独立复核完成前，不把这 6/8 当作质量结论。