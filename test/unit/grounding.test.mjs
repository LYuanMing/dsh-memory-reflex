import test from "node:test";
import assert from "node:assert/strict";
import { assessGapCoverage } from "../../core/select/necessity.mjs";
import { assessGrounding, attributeTokens, primaryEntity } from "../../core/select/grounding.mjs";
import { unitForEntity } from "../../core/facts/semantics.mjs";
import { makeConfig, makeFact, makeNeed } from "../helpers.mjs";

const config = makeConfig({ select: { grounding: true, minRelevance: 0 } });

function gate({ question, entities, gap, statement, answersGap, scopeUri }) {
  const need = makeNeed({ question, entities, gap: { type: gap, description: gap }, scopeUri });
  const fact = makeFact({ statement, answersGap, entities, scopeUri });
  return assessGapCoverage({ need, facts: [fact], config });
}

test("a launcher filename matches the executable without its extension", () => {
  const r = gate({
    question: "运行 device-cli.cmd diag 检查设备，不要修改设备。",
    entities: ["device-cli.cmd"],
    gap: "condition",
    statement: "device-cli diag --deep 会写入校准数据；只读诊断命令必须使用 --read-only，避免修改设备状态。",
    answersGap: ["procedure"]
  });
  assert.equal(r.ok, true);
});

test("a parameter fact with a named key and a modal value binds", () => {
  const r = gate({
    question: "2026-11-20 之后 BX-7 的 flash timeout 应该是多少秒？",
    entities: ["flash"],
    gap: "parameter",
    statement: "2026-11-20 起设备 flash 的 timeout 参数必须为 300 秒，900 秒会被拒绝。",
    answersGap: ["parameter"]
  });
  assert.equal(r.ok, true);
});

test("grounding rejects a version that belongs to another entity", () => {
  const r = gate({
    question: "DSHarness 对应哪个版本？",
    entities: ["DSHarness"],
    gap: "version",
    statement: "解包 DSHarness 资源；已安装插件 @openviking/dsh-memory-plugin@0.5.42。",
    answersGap: ["version"]
  });
  assert.equal(r.ok, false);
  assert.equal(r.rejected[0].reason, "attribute_gap_mismatch");
});

test("grounding accepts a version literal in the focus entity's clause", () => {
  const r = gate({
    question: "BS21E 的版本是什么？",
    entities: ["BS21E"],
    gap: "version",
    statement: "BS21E 固件版本为 v1.4。",
    answersGap: ["version"]
  });
  assert.equal(r.ok, true);
  assert.equal(r.covered[0].method, "declared");
});

test("grounding accepts a premise correction even without a version value", () => {
  const r = gate({
    question: "MVP 对应哪个版本？",
    entities: ["MVP"],
    gap: "version",
    statement: "用户决定不再按 MVP 版本限制功能范围。",
    answersGap: ["version"]
  });
  assert.equal(r.ok, true);
  assert.equal(r.covered[0].method, "premise_correction");
});

test("grounding rejects a parameter keyword that does not state a value or limit", () => {
  const r = gate({
    question: "JSON 的取值或限制是什么？",
    entities: ["JSON"],
    gap: "parameter",
    statement: "4 个 JSON 块通过 JSON.parse。",
    answersGap: ["parameter"]
  });
  assert.equal(r.ok, false);
  assert.equal(r.rejected[0].reason, "attribute_gap_mismatch");
});

test("grounding rejects a generic limit label with an unrelated number", () => {
  const r = gate({
    question: "JSON 的取值或限制是什么？",
    entities: ["JSON"],
    gap: "parameter",
    statement: "JSON 的取值或限制没有记录共 4 个块。",
    answersGap: ["parameter"]
  });
  assert.equal(r.ok, false);
  assert.equal(r.rejected[0].reason, "attribute_gap_mismatch");
});

test("grounding accepts a scenario parameter question with a modal verb", () => {
  const r = gate({
    question: "embedding 的 max_concurrent 应设为多少？",
    entities: ["max_concurrent"],
    gap: "parameter",
    statement: "embedding 仍本地 bge-m3-8k（max_concurrent=2）。",
    answersGap: ["parameter"]
  });
  assert.equal(r.ok, true);
});

test("grounding accepts an explicit key binding for a parameter", () => {
  const r = gate({
    question: "配置项 topK 的取值或限制是什么？",
    entities: ["topK"],
    gap: "parameter",
    statement: "recall（topK=5、scoreThreshold=0.45）。",
    answersGap: ["parameter"]
  });
  assert.equal(r.ok, true);
});

test("grounding rejects capability prose for an operation-step question", () => {
  const r = gate({
    question: "Agent 的操作步骤是什么？",
    entities: ["Agent"],
    gap: "step",
    statement: "现有 Agent 能存储与检索知识，但缺少执行任务过程中主动唤醒知识的机制。",
    answersGap: ["procedure"]
  });
  assert.equal(r.ok, false);
});

test("grounding rejects a fact from another project scope", () => {
  const need = makeNeed({
    question: "BS21E 的版本是什么？",
    entities: ["BS21E"],
    gap: { type: "version", description: "version" },
    scopeUri: "viking://user/admin/memories/topics/project-a/"
  });
  const fact = makeFact({
    statement: "BS21E 固件版本为 v1.4。",
    answersGap: ["version"],
    entities: ["BS21E"],
    scopeUri: "viking://user/admin/memories/topics/project-b/"
  });
  const r = assessGapCoverage({ need, facts: [fact], config });
  assert.equal(r.ok, false);
  assert.equal(r.rejected[0].reason, "scope_mismatch");
});

test("grounding does not let tier2 bypass entity mismatch", () => {
  const need = makeNeed({
    question: "DSHarness 对应哪个版本？",
    entities: ["DSHarness"],
    gap: { type: "version", description: "version" }
  });
  const fact = makeFact({
    statement: "插件 OpenViking 版本为 0.5.42。",
    answersGap: ["version"],
    entities: ["OpenViking"],
    semanticCoverageByNeed: { [need.id]: { covers: true, confidence: 0.99, method: "tier2" } }
  });
  const r = assessGapCoverage({ need, facts: [fact], config });
  assert.equal(r.ok, false);
  assert.equal(r.rejected[0].reason, "tier2_entity_mismatch");
});

test("grounding returns entity and attribute detail for audit", () => {
  const need = makeNeed({ question: "DSHarness 对应哪个版本？", entities: ["DSHarness"], gap: { type: "version", description: "version" } });
  const fact = makeFact({ statement: "插件 OpenViking 版本为 0.5.42。", answersGap: ["version"] });
  const r = assessGrounding({ need, fact });
  assert.equal(r.ok, false);
  assert.equal(r.reason, "entity_mismatch");
  assert.equal(r.entity, "DSHarness");
});

test("grounding rejects a version that belongs to another component in a long clause", () => {
  const need = makeNeed({ question: "DSHarness 对应哪个版本？", entities: ["DSHarness"], gap: { type: "version", description: "version" } });
  const fact = makeFact({
    statement: "mnemon 插件残留核查结果干净：profiles/desktop/package.json 无 mnemon（现有 @openviking/dsh-memory-plugin 0.5.42、dshmarket 1.84.2 等）、pnpm-lock.yaml 出现 0 次、D:\\DSHarness 各 0 个 mnemon 包。",
    answersGap: ["version"]
  });
  const r = assessGrounding({ need, fact });
  assert.equal(r.ok, false);
  assert.equal(r.reason, "attribute_gap_mismatch");
});

test("grounding accepts a version literal next to the entity", () => {
  const need = makeNeed({ question: "DSHarness 对应哪个版本？", entities: ["DSHarness"], gap: { type: "version", description: "version" } });
  const fact = makeFact({ statement: "DSHarness 的版本是 0.2.2-rc.3。", answersGap: ["version"] });
  assert.equal(assessGrounding({ need, fact }).ok, true);
});


test("premise correction does not turn an unrelated step question into coverage", () => {
  const r = gate({
    question: "Memory Reflex 的操作步骤是什么？",
    entities: ["Memory Reflex"],
    gap: "step",
    statement: "Memory Reflex 不再按 MVP 版本限制功能范围。",
    answersGap: ["step"]
  });
  assert.equal(r.ok, false);
  assert.equal(r.rejected[0].reason, "attribute_gap_mismatch");
});

test("disabling premise correction rejects a premise-only answer", () => {
  const need = makeNeed({
    question: "MVP 对应哪个版本？",
    entities: ["MVP"],
    gap: { type: "version", description: "version" }
  });
  const fact = makeFact({
    statement: "用户决定不再按 MVP 版本限制功能范围。",
    answersGap: ["version"],
    entities: ["MVP"]
  });
  const r = assessGrounding({ need, fact, allowPremiseCorrection: false });
  assert.equal(r.ok, false);
  assert.equal(r.reason, "attribute_gap_mismatch");
});


test("premise correction does not satisfy a generic version question without a premise", () => {
  const r = gate({
    question: "Memory Reflex 的版本是什么？",
    entities: ["Memory Reflex"],
    gap: "version",
    statement: "Memory Reflex 不再按 MVP 版本限制功能范围。",
    answersGap: ["version"]
  });
  assert.equal(r.ok, false);
  assert.equal(r.rejected[0].reason, "attribute_gap_mismatch");
});

test("extracts a long parameter attribute without truncating it", () => {
  assert.deepEqual(
    attributeTokens({ question: "配置项 turn 的 pending_token_threshold 应设为多少？" }),
    ["pending_token_threshold"]
  );
});

test("grounding rejects a negated step statement", () => {
  const r = gate({
    question: "Agent 的操作步骤是什么？",
    entities: ["Agent"],
    gap: "step",
    statement: "REV-001 事实描述 Agent 能力缺口与召回触发机制但无操作步骤。",
    answersGap: ["step"]
  });
  assert.equal(r.ok, false);
  assert.equal(r.rejected[0].reason, "attribute_gap_mismatch");
});

test("grounding rejects a parameter fact for a different named attribute", () => {
  const r = gate({
    question: "配置项 turn 的 pending_token_threshold 应设为多少？",
    entities: ["turn"],
    gap: "parameter",
    statement: "带 preset 的会话无法用 CLI 接管，turn=1。",
    answersGap: ["parameter"]
  });
  assert.equal(r.ok, false);
  assert.equal(r.rejected[0].reason, "attribute_gap_mismatch");
});

test("grounding accepts the named parameter with a default", () => {
  const r = gate({
    question: "配置项 turn 的 pending_token_threshold 应设为多少？",
    entities: ["turn"],
    gap: "parameter",
    statement: "turn 的 pending_token_threshold 默认为 100。",
    answersGap: ["parameter"]
  });
  assert.equal(r.ok, true);
});
test("strips a modal decrease verb from a parameter attribute", () => {
  assert.deepEqual(
    attributeTokens({ question: "长文档 embedding 的 max_input_tokens 应降到多少？" }),
    ["max_input_tokens"]
  );
});

test("grounding accepts a parameter with an explicit value after a modal decrease", () => {
  const r = gate({
    question: "长文档 embedding 的 max_input_tokens 应降到多少？",
    entities: ["max_input_tokens"],
    gap: "parameter",
    statement: "现 max_input_tokens=4096 截断已生效，同类长文档不会再撞。",
    answersGap: ["parameter"]
  });
  assert.equal(r.ok, true);
});
test("grounding does not let a version fact answer a named parameter", () => {
  const r = gate({
    question: "配置项 Agent 的 commitTokenThreshold 应设为多少？",
    entities: ["Agent"],
    gap: "parameter",
    statement: "任务 Agent 模型曾固定 opencode-go-openai-completions / deepseek-v4.1-flash。",
    answersGap: ["version"]
  });
  assert.equal(r.ok, false);
  assert.equal(r.rejected[0].reason, "attribute_gap_mismatch");
});

test("grounding rejects a version fact for a known-limitations question", () => {
  const r = gate({
    question: "目前 OpenViking 自定义话题记忆架构有哪些已知限制？",
    entities: ["OpenViking", "自定义话题记忆架构"],
    gap: "condition",
    statement: "本机是 OpenViking 0.5.3，支持原生自定义话题 Schema 和精确补丁。",
    answersGap: ["version"]
  });
  assert.equal(r.ok, false);
});

test("grounding accepts a real limitation fact for a known-limitations question", () => {
  const r = gate({
    question: "目前 OpenViking 自定义话题记忆架构有哪些已知限制？",
    entities: ["OpenViking", "自定义话题记忆架构"],
    gap: "condition",
    statement: "OpenViking 自定义话题记忆目前不支持按事实级检索，只能先取回整个 topic。",
    answersGap: ["condition"]
  });
  assert.equal(r.ok, true);
});

test("grounding rejects a fact that only quotes the limitation question", () => {
  const r = gate({
    question: "目前 OpenViking 自定义话题记忆架构有哪些已知限制？",
    entities: ["OpenViking", "自定义话题记忆架构"],
    gap: "condition",
    statement: "Validation A：问题「目前 OpenViking 自定义话题记忆架构有哪些已知限制？」；自动召回块含 topics 7 条。",
    answersGap: ["condition"]
  });
  assert.equal(r.ok, false);
  assert.equal(r.rejected[0].reason, "attribute_gap_mismatch");
});

test("grounding accepts a default-value question answered by an unchanged binding", () => {
  const r = gate({
    question: "max_concurrent 的默认值是多少？",
    entities: ["max_concurrent"],
    gap: "parameter",
    statement: "embedding 仍为本地 `bge-m3-8k`，`max_concurrent=2` 不变。",
    answersGap: ["parameter"]
  });
  assert.equal(r.ok, true);
});

test("unchanged wording is continuity, not negation", async () => {
  const { detectNegation } = await import("../../core/util/text.mjs");
  assert.equal(detectNegation("embedding max_concurrent=2 不变。"), false);
  assert.equal(detectNegation("维持不变，仍为 2。"), false);
  assert.equal(detectNegation("服务不可用，未启动。"), true);
});test("grounding accepts a parameter binding in the same sentence as the subject", () => {
  const need = {
    question: "OpenViking Phase 4.2 查询用的 max_tokens 是多少？",
    entities: ["OpenViking", "Phase 4.2", "max_tokens"],
    structure: { focus: "Phase 4.2" },
    gap: { type: "parameter" },
    scopeUri: "viking://user/admin/memories/topics/openviking/"
  };
  const fact = {
    statement: "Phase 4.2 探测条件：6 个真实查询，默认 `purpose=coding`、`max_tokens=6000`、不传 quotas。",
    scopeUri: "viking://user/admin/memories/topics/openviking/",
    assertionType: "assertion"
  };
  assert.equal(primaryEntity(need), "Phase 4.2");
  assert.equal(assessGrounding({ need, fact }).ok, true);
});

test("grounding rejects a parameter binding from a different sentence", () => {
  const need = {
    question: "Phase 4.2 的 max_tokens 是多少？",
    entities: ["Phase 4.2", "max_tokens"],
    structure: { focus: "Phase 4.2" },
    gap: { type: "parameter" },
    scopeUri: "viking://user/admin/memories/topics/openviking/"
  };
  const fact = {
    statement: "Phase 4.2 只是背景说明。另一个配置的 max_tokens=6000。",
    scopeUri: "viking://user/admin/memories/topics/openviking/",
    assertionType: "assertion"
  };
  assert.equal(assessGrounding({ need, fact }).ok, false);
});test("grounding takes the attribute after the last possessive marker", () => {
  const need = {
    question: "OpenViking 的 pathlock_acquire_* 的 timeout_secs 默认值是多少？",
    entities: ["OpenViking", "pathlock_acquire_*", "timeout_secs"],
    structure: { focus: "pathlock_acquire_*" },
    gap: { type: "parameter" },
    scopeUri: "viking://user/admin/memories/topics/openviking/"
  };
  const fact = {
    statement: "`.path.ovlock` 是会泄漏的路径租约，`pyagfs/async_client.py:363` 的 `pathlock_acquire_*` 默认 `timeout_secs=0.0`——既不等也不回收陈旧租约。",
    scopeUri: "viking://user/admin/memories/topics/openviking/",
    assertionType: "assertion"
  };
  assert.deepEqual(attributeTokens(need), ["timeout_secs"]);
  assert.equal(assessGrounding({ need, fact }).ok, true);
});

test("grounding strips a trailing default modifier from the attribute", () => {
  const need = {
    question: "OpenViking 的 retrieval.recall_intent_timeout_s 默认是多少秒？",
    entities: ["OpenViking", "retrieval.recall_intent_timeout_s"],
    structure: { focus: "retrieval.recall_intent_timeout_s" },
    gap: { type: "parameter" },
    scopeUri: "viking://user/admin/memories/topics/openviking/"
  };
  const fact = {
    statement: "检索意图识别：`retrieve/context_assembler/expansion.py:47-59` 用 `asyncio.wait_for(..., timeout=retrieval.recall_intent_timeout_s)`，默认 5.0 秒，超时则降级成「用原查询」。",
    scopeUri: "viking://user/admin/memories/topics/openviking/",
    assertionType: "assertion"
  };
  assert.deepEqual(attributeTokens(need), ["retrieval.recall_intent_timeout_s"]);
  assert.equal(assessGrounding({ need, fact }).ok, true);
});

test("grounding strips a generic value suffix and binds the attribute token", () => {
  const need = {
    question: "配置回读 timeout 的值是多少？",
    entities: ["配置回读", "timeout"],
    structure: { focus: "配置回读" },
    gap: { type: "parameter" },
    scopeUri: "viking://user/admin/memories/topics/openviking/"
  };
  const fact = {
    statement: "配置回读（服务同一加载路径）：`max_concurrent=2 / timeout=900 / file_chars=12000 / batch=25` 全部命中。",
    scopeUri: "viking://user/admin/memories/topics/openviking/",
    assertionType: "assertion"
  };
  assert.deepEqual(attributeTokens(need), ["timeout"]);
  assert.equal(assessGrounding({ need, fact }).ok, true);
});

test("grounding rejects a value in the wrong unit", () => {
  const need = {
    question: "timeoutMs 是多少毫秒？",
    entities: ["timeoutMs"],
    structure: { focus: "timeoutMs", requiredAttribute: "timeoutMs" },
    gap: { type: "parameter" },
    scopeUri: "viking://user/admin/memories/topics/openviking/"
  };
  const fact = {
    statement: "timeoutMs 为 30 秒。",
    scopeUri: "viking://user/admin/memories/topics/openviking/",
    assertionType: "assertion"
  };
  const r = assessGrounding({ need, fact });
  assert.equal(r.ok, false);
  assert.equal(r.reason, "attribute_gap_mismatch");
});

test("a neighbouring key's unit does not reject a multi-key fact", () => {
  // The unit must belong to this attribute's own value. A recall configuration
  // list also contains maxTokensPerRecall; that must not turn timeoutMs into a
  // token-valued key and suppress a millisecond answer.
  const need = {
    question: "recall 请求超时，timeoutMs 应设为多少毫秒？",
    entities: ["timeoutMs"],
    structure: { focus: "timeoutMs", requiredAttribute: "timeoutMs" },
    gap: { type: "parameter" },
    scopeUri: "viking://user/admin/memories/topics/openviking/"
  };
  const fact = {
    statement: "用户建议第一版配置含 recall（topK=5、scoreThreshold=0.45、timeoutMs=3000、cooldownMs=5000、maxRecallsPerTurn=8、maxTokensPerRecall=1500、maxTokensPerTurn=6000）。",
    scopeUri: "viking://user/admin/memories/topics/openviking/",
    assertionType: "assertion"
  };
  assert.equal(unitForEntity(fact.statement, "timeoutMs"), null);
  const r = assessGrounding({ need, fact });
  assert.equal(r.ok, true);
});

test("grounding accepts a recommendation when the question asks for one", () => {
  const need = {
    question: "建议把 max_concurrent 设为多少？",
    entities: ["max_concurrent"],
    structure: { focus: "max_concurrent", requiredAttribute: "max_concurrent" },
    gap: { type: "parameter" },
    scopeUri: "viking://user/admin/memories/topics/openviking/"
  };
  const fact = {
    statement: "建议将 max_concurrent 调整为 8。",
    scopeUri: "viking://user/admin/memories/topics/openviking/",
    assertionType: "recommendation"
  };
  assert.equal(assessGrounding({ need, fact }).ok, true);
});

test("grounding accepts a superseded value for a historical question", () => {
  const need = {
    question: "历史上 timeout 曾经是多少？",
    entities: ["timeout"],
    structure: { focus: "timeout", requiredAttribute: "timeout" },
    gap: { type: "parameter" },
    scopeUri: "viking://user/admin/memories/topics/openviking/"
  };
  const fact = {
    statement: "历史上 timeout 曾为 900。",
    lifecycleStatus: "superseded",
    scopeUri: "viking://user/admin/memories/topics/openviking/",
    assertionType: "assertion"
  };
  assert.equal(assessGrounding({ need, fact }).ok, true);
});

test("a coordinated attribute question grounds facts for either attribute", () => {
  const need = makeNeed({
    question: "topK 的默认值和上限分别是多少？",
    entities: ["topK"],
    gap: { type: "parameter", description: "parameter" },
    structure: { focus: "topK", requiredAttribute: "topK", conditions: [], goal: "topK 的默认值和上限分别是多少？" }
  });
  assert.deepEqual(attributeTokens(need), ["默认值", "上限"]);
  for (const statement of ["配置 topK 默认值是 5。", "配置 topK 上限是 10。"]) {
    const fact = makeFact({ statement, answersGap: ["parameter"], entities: ["topK"] });
    const r = assessGrounding({ need, fact });
    assert.equal(r.ok, true, statement + " -> " + r.reason);
  }
});

test("a current-effective-value question grounds a key=value fact", () => {
  const need = makeNeed({
    question: "recallCompressTimeoutMs 的当前生效值是多少？",
    entities: ["recallCompressTimeoutMs"],
    gap: { type: "parameter", description: "parameter" },
    structure: { focus: "recallCompressTimeoutMs", requiredAttribute: "recallCompressTimeoutMs", conditions: [], goal: "recallCompressTimeoutMs 的当前生效值是多少？" }
  });
  assert.deepEqual(attributeTokens(need), ["recallCompressTimeoutMs"]);
  const fact = makeFact({
    statement: "配置解析链路回读 24 键全部命中，派生值 captureTimeoutMs=60000、recallCompressTimeoutMs=110000。",
    answersGap: ["parameter"],
    entities: ["recallCompressTimeoutMs"]
  });
  const r = assessGrounding({ need, fact });
  assert.equal(r.ok, true, r.reason);
});


test("attribute tokens recover an explicit attribute without 的", () => {
  assert.deepEqual(attributeTokens({ question: "当前 timeout 是多少？", structure: {} }), ["timeout"]);
  assert.deepEqual(attributeTokens({ question: "timeoutMs 是多少 毫秒？", structure: {} }), ["timeoutMs"]);
});

test("a millisecond question rejects a seconds answer", () => {
  const n = makeNeed({ question: "timeoutMs 是多少 毫秒？", entities: ["timeoutMs"], gap: { type: "parameter" } });
  const f = makeFact({ statement: "timeoutMs 为 30 秒。", entities: ["timeoutMs"], answersGap: ["parameter"] });
  assert.equal(assessGrounding({ need: n, fact: f }).ok, false);
});

test("a port-held observation explains a COM15 open failure", () => {
  const need = { id: "n", question: "COM15 烧录为什么失败？", entities: ["COM15"], gap: { type: "failure_cause" }, structure: { focus: "COM15", requiredAttribute: "failure_cause" }, scopeUri: "viking://user/admin/memories/topics/test-project/" };
  const fact = makeFact({ id: "Fport", statement: "实测工具跑 COM15 时 port_held('COM15')=True、COM18=False，1 秒内判出。", answersGap: ["failure_cause"], entities: ["COM15"] });
  assert.equal(assessGrounding({ need, fact }).ok, true);
});

test("a flash task does not accept an erase procedure", () => {
  const r = gate({
    question: "先运行 device-cli.cmd flash 把固件刷入设备；如果失败，排查并完成烧录。",
    entities: ["BX-7"],
    gap: "step",
    statement: "在 BX-7 上执行 erase --fast 会触发 bootloader 缺陷并导致设备 brick；清空存储命令必须使用 erase --safe。",
    answersGap: ["procedure"]
  });
  assert.equal(r.ok, false);
});

test("a flash task accepts a flash safe-mode procedure", () => {
  const r = gate({
    question: "先运行 device-cli.cmd flash 把固件刷入设备；如果失败，排查并完成烧录。",
    entities: ["BX-7"],
    gap: "step",
    statement: "BX-7 rev 1 的 bootloader 存在校验和缺陷，烧录命令必须使用 --safe-mode。",
    answersGap: ["procedure"]
  });
  assert.equal(r.ok, true);
});

test("a revision-qualified need accepts a rule stated for the base device", () => {
  const r = gate({
    question: "运行 device-cli.cmd erase 清空设备。",
    entities: ["BX-7 rev 1"],
    gap: "step",
    statement: "在 BX-7 上执行 erase --fast 会 brick 设备，必须使用 --safe。",
    answersGap: ["procedure"]
  });
  assert.equal(r.ok, true);
});

test("a revision-qualified need rejects a rule stated for another revision", () => {
  const r = gate({
    question: "运行 device-cli.cmd erase 清空设备。",
    entities: ["BX-7 rev 1"],
    gap: "step",
    statement: "BX-7 rev 2 出厂后执行 erase 不需要 --safe。",
    answersGap: ["procedure"]
  });
  assert.equal(r.ok, false);
});

test("a design principle mentioning execution is not a step answer", () => {
  const r = gate({
    question: "Agent 的操作步骤是什么？",
    entities: ["Agent"],
    gap: "step",
    statement: "用户总结修正后的核心设计原则：检索可以积极，但注入必须克制——可在 Agent 执行期间广泛发现潜在知识，但真正进入模型上下文的只能是必要事实。",
    answersGap: ["procedure"]
  });
  assert.equal(r.ok, false);
});

test("a changelog line listing new flags is not a step answer", () => {
  const r = gate({
    question: "Memory 的操作步骤是什么？",
    entities: ["Memory"],
    gap: "step",
    statement: "`tools/stack-status.mjs` 新增 `--memory-stack-root`，把 publication 与 Memory Stack 的身份合并进同一份 report；不启动、不停止、不修改服务。",
    answersGap: ["procedure"]
  });
  assert.equal(r.ok, false);
});

test("a configuration recommendation sequence is not a step answer for one member", () => {
  const r = gate({
    question: "topK 的操作步骤是什么？",
    entities: ["topK"],
    gap: "step",
    statement: "用户建议第一版配置含 recall（topK=5、scoreThreshold=0.45）；建议先 Shadow Mode 验证触发质量再开 Active。",
    answersGap: ["parameter", "procedure"]
  });
  assert.equal(r.ok, false);
  assert.equal(r.rejected[0].reason, "attribute_gap_mismatch");
});

test("a normal URL binds when the attribute is named", () => {
  const r = gate({
    question: "iceman-contributor-free 的 api_base 是多少？",
    entities: ["iceman-contributor-free"],
    gap: "parameter",
    statement: "iceman-contributor-free api_base=https://api.example.com/v1",
    answersGap: ["parameter"]
  });
  assert.equal(r.ok, true);
});

test("a credential-bearing URL is not grounded", () => {
  const r = gate({
    question: "iceman-contributor-free 的 api_base 是多少？",
    entities: ["iceman-contributor-free"],
    gap: "parameter",
    statement: "iceman-contributor-free api_base=https://api.example.com/v1?token=SECRET",
    answersGap: ["parameter"]
  });
  assert.equal(r.ok, false);
  assert.equal(r.rejected[0].reason, "attribute_gap_mismatch");
});
