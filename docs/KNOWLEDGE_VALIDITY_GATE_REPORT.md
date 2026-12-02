# Knowledge Validity Gate 实现与实验报告

**状态**：Implemented / Tested / Shadow-Observed；**未生产启用**
**日期**：2026-11-30
**需求来源**：m23354 第 4、5 条
**代码**：`core/ksc/contract.mjs`、`core/select/validity.mjs`、`core/select/pipeline.mjs`、`core/runtime/app.mjs`、`core/inject/format.mjs`
**报告口径**：实现与隔离证据；不宣称生产 Task Success。

## 1. 结论

1. 门禁已实现在必要性、Context Awareness、Memory Gain **之前**：`app.applyKnowledgeValidity` 在 `expandGraphCandidates` 后、`assessSemantics`/`buildContextKnowledge` 前过滤候选；`select` 内再次在 `necessityGate` 前执行 `validityGate`。
2. 已确认失效的事实不能靠高相关、高收益或低 token 进入注入：`validityGate` 在打分前移除 `invalid`，并且组级最终复核 `revalidateGroups` 在注入事务前再删一次。
3. `unknown` 不提升为 current：默认 `conditional` 并附“当前有效性未记录：条件化参考”；可配置 `unknownPolicy=abstain` 或 `allowConditional=false`。
4. 历史查询允许旧事实，但必须显式标记“历史记录：不是当前有效知识”；当前问句下 `superseded/retired/outdated/expired` 一律拒绝。
5. 真机 Shadow 已验证标记出现在注入块中：`session-e5182844-cf2d-4c97-b20c-7167e90e5b23` step2，`F54971e3e0d`，`validityConditional=[{reason:"unknown_validity"}]`，注入块含“知识有效性：当前有效性未记录：条件化参考”；无真实注入/账本。
6. Memory Ops KSC 代码（IN_PROGRESS）已通过隔离 Fact API v2（1943，只读）提供 assertion/lifecycle/eligibility/risk/successor；Reflex 客户端默认 `apiVersion=v2` 并已真实消费。2026-11-30 的 `maxTopics=1` 真机 Shadow 会话 `session-302255ea-aa96-4eeb-83ed-adb08645abde` 首次由 v2 断言 `asrt-3be237853d0e0d3e1808`（F061）独有补回 Topic Top-1 之外的 `context-notes.md` 事实，选中 173 tokens，并因 `evidence_not_current` 标为条件化；step3 已抑制重复注入。这仍是隔离 KSC，不是生产 KSC，也不是 Task Success 证据。
7. “已确认失效”规则已在隔离 Fact API 的真实 lifecycle 标签上验证（20/20 superseded 被当前问句拒绝，20/20 历史问句允许；10/10 hypothesis 条件化；10/10 current 有效），但这不是生产 KSC，也不是生产失效样本。

## 2. 顺序与调用点

```text
pre-step
  → 同步/异步召回（Topic、Fact API、FactIndex）
  → expandGraphCandidates
  → applyKnowledgeValidity   ← 过滤候选，写 knowledge_validity
  → assessSemantics (Tier2)
  → buildContextKnowledge
  → select:
        validityGate           ← 必要性之前
        necessityGate
        context awareness / known
        group generation / memory gain
        dependency closure
  → revalidateGroups           ← 注入前最终复核
  → controller.attempt
```

设计理由：

- 若先做 Context Awareness，失效事实会被误判为“已知/可复用”，污染八态。
- 若先做 Memory Gain，高收益会掩盖失效状态。
- 若只在选择前做一次，异步召回或并发 generation 变化可能在准备注入前引入旧事实；所以最终复核单独存在。

## 3. 状态与规则

`assessKnowledgeValidity` 返回四种状态：

| 状态 | 含义 | 是否可注入 | 标记 |
|---|---|---|---|
| `valid` | current/active/validated 且证据不弱 | 是 | 无 |
| `conditional` | unknown lifecycle、弱证据、high/critical 风险 | 是（可配拒绝） | 是 |
| `historical` | 历史问句下的旧/过期/被取代事实 | 是（仅历史查询） | 是 |
| `invalid` | 不合格、撤销、retracted、过期当前问句、generation/revision 不匹配等 | 否 | 无 |

硬拒顺序：

1. `eligibility === false`
2. lifecycle `invalid|revoked`
3. resolution `retracted|invalid`
4. `riskOverlay.level === "block"`
5. registry generation 不匹配
6. assertion revision 不匹配
7. `validUntil` 过期（历史问句转 historical）
8. 旧 lifecycle / `supersededBy` 非空（历史问句转 historical）
9. high/critical 风险 → conditional（`allowConditional=false` 则 invalid）
10. current + 弱证据 → conditional
11. unknown → conditional/abstain

## 4. 配置

```json
{
  "select": {
    "knowledgeValidity": {
      "enabled": true,
      "historicalQueryAllowance": true,
      "unknownPolicy": "conditional",
      "allowConditional": true,
      "maxRiskLevel": "high"
    }
  }
}
```

- `unknownPolicy`：`conditional`（默认）或 `abstain`。
- `allowConditional=false`：把弱证据/高风险/unknown 直接拒绝，用于严格场景。
- `maxRiskLevel` 目前用于配置校验与风险分支；后续可细化到 moderate。
- 未改 `minRelevance`/`scoreThreshold`，门禁不靠调阈值通过。

## 5. 注入块标记

`core/inject/format.mjs` 在每条事实正文后追加：

- `知识有效性：当前有效性未记录：条件化参考`
- `知识有效性：证据等级不足：作为条件化参考，使用前需核验`
- `知识有效性：风险标记较高：作为条件化参考，使用前需核验`
- `知识有效性：历史记录：不是当前有效知识，仅用于历史查询`

标记是注入文本的一部分，模型可见；不是仅日志。

## 6. 实验与证据

### 6.1 真机 Shadow（unknown lifecycle）

- 探针：`probe/reflex-topic-only-shadow.patch.yml`，mock LLM，Topic-only。
- 会话：`session-e5182844-cf2d-4c97-b20c-7167e90e5b23`。
- 问题：`captureToolMaxChars 默认值和上限是多少？`
- step2 `shadow_decision`：注入 `F54971e3e0d`，`tokens=251`。
- `pre_step_decision.validityConditional=[{"id":"F54971e3e0d","reason":"unknown_validity"}]`。
- 注入块包含“知识有效性：当前有效性未记录：条件化参考”。
- 无真实注入、无 ledger（shadow 模式）。

证据：

- `docs/evidence/KSC-VALIDITY-20261130.json`：1,588 B，SHA256 `ad3b1cd5df2a442d3321ea73e6fb97fb92d49aa0eb5d20ba8fe1e729b651af72`。
- `docs/evidence/KSC-VALIDITY-20261130.txt`：466 B，SHA256 `1a4034ae8a329da03d61af6b62e07f1bc6b0ca4b097ac37d1a719a423b6db02a`。

### 6.2 隔离 Fact API 的 KSC 投影（v1 semantics）

- 服务：`http://127.0.0.1:1945`，`fact-api-v1`，只读，PID 17136。
- Registry：`_work/joint-registry-3`，10,429 facts / 381 topics，`generated_at 2026-11-30T07:14:22.580726Z`。
- 查询 `max_concurrent` 返回 `semantics`：subject=embedding、attribute=max_concurrent、value=2、modality=configured、lifecycle=current、owners=[embedding]。
- `fact-api-ksc-live.test.mjs` 2/2：真实 semantics 投影与 KSC 投影可 validate；resolve 保持 `fact_uid` 身份。

证据：

- `docs/evidence/FACT-API-KSC-20261130.json`：2,541 B，SHA256 `0d9bf570c7a21844a96ffb411cade909264f2e90a2b1b6edf9db06ed05b1d7ff`。
- `docs/evidence/FACT-API-KSC-20261130.txt`：519 B，SHA256 `ce5e6eb49a5bc90e0f3d6b704500e66b1fca979824ea0e5a91ef162304bb6d94`。

### 6.2.1 Fact API v2（KSC 1.0）真实 HTTP 联调

- 隔离服务：`http://127.0.0.1:1943`，`fact-api-v2`，只读；快照 generation `gen-b80ea15824c5a742e64ac8b6`；11,148 assertions / 367 topics / 2,002 knowledge keys / 521 relations / 681 risks；`relation_revision=1`，`semantic_checkpoint=058eb203…`，`corpus_completeness=partial`。
- 客户端：`core/retrieval/fact-api.mjs` 默认 `apiVersion:"v2"`；`ensureReady` 校验 schema、snapshot current、read-only、generation；`assertionToFact` 强制 scope 并保留 assertion/lifecycle/eligibility/risk/source revision；v1 仅在显式 `apiVersion:"v1"` 时启用，缺失 validity 能力时写 `fact_api_v1_degraded`。
- 真实 HTTP：8 个 v2 路由全部 200（health 202 ms、search 233 ms、by-id 159 ms、current 318 ms、history 109 ms、relations 112 ms、risk 108 ms、eligibility 166 ms），证据 `docs/evidence/KSC-V2-CLIENT-HTTP-1943-20261130.json`。
- 真机 C（`session-302255ea-aa96-4eeb-83ed-adb08645abde`，headless shadow，mock LLM，`maxTopics=1`）：step1 准入 need；step1 异步 518 ms 返回 10 候选；v2 断言 `asrt-3be237853d0e0d3e1808`（F061，lifecycle current，eligibility eligible）排名第一；step2 选中 173 tokens，`validityConditional=[{reason:"evidence_not_current"}]`；step3 `needs=[]`、`known=1`，无重复注入。Topic Top-1 是 `dsh-runtime-and-mcp.md`，断言来源 `context-notes.md` 不在 Top-1，因此这是 v2 路径补回，不是 Topic 重复。
- 早先 `session-5e737463…` 的 173 tokens 归因已撤回：该次是 Topic read 预算失败造成的路径差异，不是 v2 独有召回证据；保留为历史。
- 证据：`docs/evidence/KSC-V2-REAL-DSH-20261130.json`、`KSC-V2-REAL-DSH-decisions-20261130.jsonl`、`KSC-V2-CLIENT-HTTP-1943-20261130.json`。
- 限制：v2 搜索是短文本词项检索，中文自然语言配置问句和多数配置键返回 0；`corpus_completeness=partial`；单 prompt、mock LLM、Shadow，无真实注入/账本；不能据此宣称失效知识生产可用或 Task Success。

### 6.3 Generation 失效

- 若 `state.factApiGeneration` 与 health 的 `registry.generated_at` 不一致，Fact API 候选被清空并记录 `fact_api_generation_changed`（D-079）。
- 这是“候选失效”，不是“已注入上下文撤回”；报告不把两者混同。


### 6.4 隔离 Fact API 的真实 lifecycle 标签（2026-11-30）

脚本 `eval/validity-real-cases.mjs` 从只读 Fact API 1945 读取已有 lifecycle 标签，不构造失效事实：

| 输入 | 数量 | 当前问句 | 历史问句 |
|---|---:|---|---|
| `status=superseded` | 20 | 20/20 invalid（stale_lifecycle） | 20/20 historical，允许且带标记 |
| `status=hypothesis` | 10 | 10/10 conditional（unknown lifecycle） | 未单独统计 |
| `status=current` | 10 | 10/10 valid | 未单独统计 |

- `validityGate`：当前问句 usable=0 / rejected=20；历史问句 usable=20 / rejected=0。
- 结果文件：`eval/results/validity-real-cases.json`，14,444 B，SHA256 `29eb6060ab2478712033eed91a974c76578dd50ae844ba75261e50a8d7a0df25`。
- 限制：lifecycle 标签来自派生 Registry 的 `lifecycle_status`，不是 Memory Ops 正式 KSC 端点；这 20 条 superseded 的 `superseded_by_uids` 为空，所以只验证 lifecycle 拒绝，不验证取代链解析；问题为通用合成问句，不评估 Need Detection；无注入尝试。

### 6.5 测试

- `test/unit/validity.test.mjs` 10/10：ineligible、revoked、retracted、superseded 当前/历史、validUntil、generation/revision mismatch、unknown、block 风险。
- `test/unit/ksc-contract.test.mjs` 5/5。
- `test/integration/app.test.mjs`：validity gate 在 pre-step 过滤，最终复核删除组。
- `test/unit/fact-api-v2.test.mjs` 11/11、`test/integration/fact-api-v2-live.test.mjs` 7/7（隔离 1943）、`test/contract/ksc-v2-fixtures.test.mjs` 5/5。
- 全量：414 tests / 396 pass / 18 skipped（标准，`tests-full-20261130bu.txt`）；414/414（live，`tests-full-20261130bv.txt`）。

## 7. 尚未验证 / 风险

1. **无生产 KSC**：Memory Ops KSC 仍是 IN_PROGRESS；1943 是隔离服务，没有生产 lifecycle 样本。
2. **无真实跨 Topic 取代**：1943 的 superseded 样本 `superseded_by=[]`、`resolution_status=relation_incomplete`，客户端 `successorFor` 返回 null；fixture 覆盖分支，真实取代链仍未验证。
3. **unknown 默认条件化可能仍注入旧知识**：这是有意的保守策略，但在生产前需要人工复核“条件化参考”是否足够安全；严格模式 `unknownPolicy=abstain` 可作对照。
4. **历史查询识别是启发式**：中文关键词覆盖有限；误判会允许旧事实，需在 E3/E4 数据集验证。
5. **最终复核的并发窗口**：pre-step 最后检查与事务之间仍有毫秒级窗口；Reflex 不假设能撤回已持久化内容，只保证不在已知失效时注入。
6. **报告没有证明“失效知识不冒充当前”在真实任务中的比例**；下一阶段用独立 E3 对抗集和 Shadow 统计。

8. **版本缓存只覆盖同一 session 内看到的较新值**：Fact API 每次返回后记录 assertion/source/relation revision；缓存中较旧候选会被拒。但跨进程/跨 session 的 revision 地图不持久化，且没有服务端 relation revision 字段，不能宣称完整跨代校验。

## 8. 下一步

1. Memory Ops KSC 转入生产前，继续用隔离 1946 做客户端回归；不得把隔离结果写成生产交付。
2. 构建 E3 对抗集（同名不同实体、同实体不同属性、单位、版本、当前/建议、配置/物理能力、条件、元事实、否定假设）。
3. 在 Shadow 中统计 `knowledge_invalid`、`conditional`、`historical` 的比例和人工复核。
4. 用真实跨 Topic 取代链验证 `successor` 解析与 `corpus_completeness=partial` 的降级语义。

## 8. KSC v2 资格语义与 pre-step 重验（2026-11-30）

- v2 断言转换不再把资格压成布尔：`eligibilityStatus` 保留 `eligible/conditional/ineligible`，`conditional` 保持条件化参考，`ineligible` 在 validity gate 硬拒。
- v1 缺失 lifecycle 时默认 `unknown`，不再冒充 `current`；v1 缺 validity 能力时记录 `fact_api_v1_degraded`。
- pre-step 最终复核检查 assertion/source/registry/relation/risk revision、scope、适用性、上下文已知与条件；组级失败整组拒绝。
- 真机 C 只观察到 `validityConditional`，没有诱发并发 generation/relation 变化；因此 pre-step 重验是单测/集成级证据，不是真实竞态证据。详见 `docs/PRE_STEP_REVALIDATION_REPORT.md`。

## 9. Topic-only 旧事实与已提交 successor（2026-12-01）

此前 validity 报告缺少一个真实路径：KSC 关系为 **committed** 时，Topic 只返回旧事实、Fact API `status=current` 返回 0，Reflex 需要先解析 successor，再让 validity gate 拒绝旧候选。

- 隔离 fixture `_work/p036b-successor`：`alpha.md` 的 F001 为 `timeout=900 秒`，`beta.md` 的 F001 为 `timeout=300 秒`；经真实 Executor 执行 `SUPERSEDE_FACT`，再以 `ksc.pipeline --commit-authority isolated_eval` 构建 `ksc3`。manifest 记录 `authority_gate.authoritative_commit=true`、`authority=isolated_eval`、`relation_status_counts={"committed":1}`；旧断言 `superseded_by=[asrt-ae769…]`，新断言 `unknown/conditional`。
- Reflex active：Fact API 1949 的 `resolve` 返回旧断言 superseded；`current` 返回 300 条件化 successor。`resolveTopicSuccessors` 现在把 resolved 的 KSC 生命周期/取代关系附着到原 Topic 候选上，old 候选被 `validityGate` 以 `stale_lifecycle` 拒绝；最终只注入 300，块内含条件化 marker，不含 900（`session-bd54c814-c5ca-4e59-86b7-9e3eda8ae932`，seq 25，161 tokens）。
- 对照组：official plugin 先把 300 放入可见上下文，Reflex 将 successor 判为 `fully_known`，abstain `fully_known_context`，无注入、无 ledger（`session-ccfc8841-5e81-4b12-9127-e704aae46e8e`）。
- 证据：`docs/evidence/P036-TOPIC-SUCCESSOR-REAL-20261201.json`；回归测试 `test/integration/app.test.mjs` 的 “a stale Topic candidate gets KSC lifecycle before the validity gate”。
- 限制：2-fact 隔离 fixture、local Topic stub、mock LLM；`isolated_eval` 不是生产权威；300 仍是条件化参考，不是确定当前值。
## 10. Source-backed current 真机样本（2026-12-01）

m31928 要求验证“当前状态”问句不能仅凭 source-backed current 直接以确定值注入。Memory Ops 的 policy 已撤销 source-backed active default（`lifecycle.py` 注释 `SOURCE_BACKED_ACTIVE_DEFAULT_REVOKED = True`），但真实 KSC 快照中仍有 `lifecycle_status=current`、`lifecycle_basis=derived_supported`、`evidence_status=unverified/user_reported` 的断言。Reflex 的 gate 对这类行在“当前值”问句下降级为 `conditional`。

- 后端：隔离 Fact API v2 `127.0.0.1:1950`，registry `_work/joint-registry-2`，KSC `_work/ksc-impl/snapshot-20261130T1725Z`，generation `gen-b80ea15824c5a742e64ac8b6`，relation_revision 1，risk_revision 0，snapshot current。
- 会话：active，mock LLM，route=abstain（只测 Fact API 路径），scope `viking://user/admin/memories/topics/openviking/`，prompt“embedding 的 max_concurrent 当前值是多少？只回答数字。”，`session-048fcc4b-79ad-40da-93b9-0d519f14692a`。
- 候选 `asrt-3be237853d0e0d3e1808`（F061）：lifecycle current、basis derived_supported、evidence unverified、eligibility eligible；`validityConditional=[{reason:"source_backed_current_only"}]`，decision=inject，192 estimated tokens。
- 注入块（seq 25）含“知识有效性：当前值仅有来源支持（无显式权威/强证据）：作为条件化参考，使用前需核验实际状态”，没有把它写成确定当前值；ledger 已提交 `txn-53d2860e-7c29-4eae-8265-fcfdc2519649`。
- 8/8 检查通过：active session、v2 ready、候选为 current source-backed、decision inject、marker 存在、ledger seq=25、statement 存在、无确定值措辞。
- 证据：`docs/evidence/SOURCE-BACKED-CURRENT-REAL-20261201.json`；可复现探针 `probe/reflex-source-current.patch.yml`。
- 限制：mock LLM、单轮、单工具步骤、隔离快照；该行本身是 weak evidence 的 embedding 配置值，本样本只证明 gate 行为，不证明该值正确，也不是生产 Task Success。

## 11. 风险确认与撤销真机（2026-12-02）

m31928 item ③ 要求覆盖“风险确认/撤销”。Reflex 的 hard gate 只看 `ksc.riskOverlay.level === "block"`（`core/select/validity.mjs`），而 Fact API 只在 `risk.blocked_for_current === true` 时给出 block（`core/retrieval/fact-api.mjs`）。上一轮只有单元测试，这一轮补了真实隔离后端 + 真实 DSH 会话的成对证据。

**后端前提（真实快照负结果）**：`_work/ksc-snapshot-1` 的 12,257 条断言里 risks 864 条全部是 `suspected`（stale_as_current 710、fact_loss 78、unresolved_conflict 67 等），**blocking 0 条**。原因是 95.6% 的断言 owner 为 NULL，identity 无法解析，`relations.infer_relations` 以 `missing_identity_tokens` 跳过，因此没有 confirmed CONTRADICT，也就没有 confirmed risk。生产语料目前无法产生 blocking risk，这是后端语义限制，不是 Reflex gate 未生效。

**确认阶段**：隔离 fixture `_work/r47-risk4` 用 dotted key 写两条同 key 事实 `vlm.max_concurrent=2`（alpha）与 `=4`（beta）；KSC 解析出 owner=vlm、identity=resolved、conflict=confirmed、risks 2 条 `unresolved_conflict/confirmed`，Fact API 对两条都返回 `blocked_for_current=true`。会话 `session-1ebcc7ce-77e0-4689-a5e4-4c9462b82a36`（active、mock LLM、Fact API 1953）：step 2 `knowledge_validity` 丢弃 2 条，`reason=risk_blocked`，decision=abstain/no_candidates，无 injection-ledger。

**撤销阶段**：经真实 Executor 执行 `SUPERSEDE_FACT`（`tx-evo-ae85be01526477ba`，completed），alpha 写入 `已取代；由 …/beta.md#F001 取代`；`registry_sync` + `ksc.pipeline --commit-authority isolated_eval` 得到 `gen-92e47c673e9304f0570b759b`：commit committed=1、conflict=none、risks 0、alpha superseded（successor=beta）。会话 `session-cf9db681-be12-4bd1-8aa3-2cd84a68d0ca`（active、Fact API 1954）：alpha 以 `ineligible` 被丢弃，canonical beta `asrt-81826c4aa949147a0e49` 注入（valence conditional / `ksc_conditional`），seq 25、155 tokens、ledger `txn-7c3fbad5-1dd7-4d9d-b8c2-6dd38da38054`；注入块含 `vlm.max_concurrent=4`，不含 `=2`。

**检查**：`eval/risk-revocation-evidence.mjs` 输出 12/12：后端确认 blocking、Reflex 丢弃两条、无注入、撤销已提交、冲突清零、无 blocking risk、canonical 注入、旧事实未注入、账本一条、块含新值、块无旧值、两阶段 generation 不同。

**证据**：`docs/evidence/RISK-REVOCATION-REAL-ACTIVE-20261202.json`（6,476 B，SHA256 `0883cc46…f6e03`）；审计 `R47-RISK-BLOCKED-decisions.jsonl`（13,675 B，`8d55cdd0…e3e`）、`R47-RISK-REVOKED-decisions.jsonl`（9,935 B，`44c873b3…5442`）、`R47-RISK-REVOKED-ledger.jsonl`（1,030 B，`e029de2e…d72af`）。

**限制**：2-fact 合成 fixture、mock LLM、`isolated_eval` 是隔离权威不是生产权威；只有 dotted key 能产生 identity，普通中文句式仍 owner=NULL；本样本证明 gate 对后端 blocking/撤销的反应，不证明生产语料能自动产生可确认冲突，也不是 Task Success。

## 12. 当前任务否定事实条件（2026-12-02）

- 入口：`core/facts/parser.mjs` 的 `finalizeFact` 识别 `条件：` 并写入 `conditions`；此前只靠通用条件探测，显式「条件：启用 VLM」不进入结构化条件。
- 判定：`core/select/applicability.mjs` 的 `conditionRevoked(condition, taskText)` 从条件中取英文/版本 subject，检查其前面 10 个字符内的否定词（没有/没/未/不/不再/关闭/禁用/停用/关掉），并用 `HYPOTHETICAL` 排除「如果/假如/假设/是否/吗」句式；`checkApplicability` 在 scope 检查后返回 `condition_negated`。
- 任务文本来源：`core/runtime/app.mjs` 的 `runtimeFacts.taskText = taskFrame.question ?? decisionFrame.question`，不是整段消息拼接，避免把历史条件误当当前否定。
- 真机 active：`session-3669e8e9-e650-458f-baf3-2d8047e7c933`（stub 18096 返回带条件事实，Fact API 关闭）step 2 弃权 `not_applicable`，rejected 明细 `condition_negated`，无注入、无账本。条件未解析的首跑则实际注入 168 tokens，形成前后对照。
- 检查 10/10：事实含条件、任务否定成立、need 准入、召回返回事实、候选 id 存在、decision=abstain、reason=not_applicable、明细 condition_negated、无 ledger、无 prepared 事务。
- 证据：`docs/evidence/CONDITION-REVOKED-REAL-ACTIVE-20261202.json`（1,876 B，`d80f8fb5…c506c`）；`CONDITION-REVOKED-decisions.jsonl`（10,551 B，`acf8da91…a826`）。
- 限制：只测「任务明确否定条件」；权限撤销、条件在会话中途变化、多条件组合仍缺；stub + mock LLM，不是 Task Success。

## 13. pre-step 按 need 有效 scope 复核（2026-12-03）

- 问题：`revalidateGroups` 原先只看会话级 `allowedScopes`（base + 全部 allowlist）。need 在 recall 时已把跨项目读取收窄到 `effectiveScopeUris`，但注入前即使任务依据消失，会话级 allowlist 仍会放行该项目的候选。
- 修改：`revalidateGroups` 优先用 `need.effectiveScopeUris`，没有时才回退 `runtimeFacts.allowedScopes`；`onPreStep` 每步以 `currentTaskOnly:true` 重新解析 open need 的 effective scope——只看当前 `frame.objective/pendingDecision`，不把 need 的原始问题当作当前权限依据；变化写 `need_scope_changed`。
- 测试：validity 71/71 子集通过，新增「need 的窄 scope 撤销跨项目事实」；全量标准 527（509 pass + 18 skipped）、full live 527/527。
- 回归：8 项目 scope 矩阵重跑，SHA256 `626858f0…674b` 不变，outOfScope 0、errors 0。
- 限制：**没有真实宿主权限撤销事件**，只有单元/集成证据；没有跨项目 active 真机样本，不能宣称运行时权限变化已验收。D-165。

## 14. 用户显式撤销跨项目读取（2026-12-03）

- 实现 `taskRevokesProject(text, project)`：识别「不要/不再/禁止/不能/不允许/别/停止 + 使用/访问/读取/引用/调用/查询/看/用 + 项目名」以及后置「项目名…记忆不要用」。
- `resolveEffectiveScopes` 现在把 `frame.constraints` 纳入文本；此前只看 objective/pendingDecision，而 task frame 已把前置约束从 ask 中剥离，导致「不要再使用 X」永远到不了 scope 解析。
- 真机 A/B（真实 OpenViking 0.5.3 只读 1934、mock LLM、multi-project base=openviking、allowlist=sparklink-eval）：
  - 对照 `session-7e6e56a1-9d6e-4b74-bda3-ade2b0d21e62`：effective scopes 为 openviking（default）+ sparklink-eval（task-basis），denied 空。
  - 撤销 `session-ef4915f7-29f7-4546-8637-15c91c4449f5`：effective scopes 只有 openviking，denied=[sparklink-eval: task_revoked]；blocking constraint need 的 `recall_result.scopes` 只有 `.../openviking/`；两个 need 均 `abstain/gap_not_covered`，无 ledger。
- **7/7** 检查：对照扩展跨项目、撤销移除、原因记录、召回只用会话 scope、撤销后不注入、无账本、对照保留基础 scope。
- 证据：`docs/evidence/SCOPE-REVOCATION-REAL-20261203.json`（4,397 B，SHA256 `2040ac4b2a3ebd88a534d9c6bb39f289239a4e8d41cd0f23e3ef73407a2993d0`）。
- 限制：这是**单条用户消息里的显式任务级撤销**，不是宿主 ACL 撤销或会话中途权限变化；两项目、单查询、无注入（没有事实覆盖问题），mock LLM，不是 Task Success。跨轮恢复撤销也未证明：open need 不随快照恢复，resume 后 pre-step 重建新 need。D-169。
