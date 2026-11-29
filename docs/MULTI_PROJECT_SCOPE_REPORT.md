# 多项目 Scope 报告（m14964 / I 工作流）

**状态**：Implemented / Tested / Live-validated in isolation / Production default single-project
**日期**：2026-11-29
**范围**：Reflex 的 Allowed / Session / Need / Effective 四层 scope 解析；不修改 OpenViking 生产 ACL，不把跨项目扩展变成全库检索。

## 1. 结论

1. 默认行为没有改变：`scope.mode="single"` 时只读当前 session 项目。
2. 新增可选 `scope.mode="multi-project"`：必须显式 `allowCrossProject=true`，且只能读 `scope.projects` 白名单中的项目；每 need 最多扩展 `maxCrossProjectScopes`（1–3）个项目。
3. 跨项目扩展需要任务依据：任务文本必须在项目名附近出现“项目/仓库/历史/对比/比较/上次/之前/跨项目…”等依据词；宿主也可以通过 `need.scopeProject` 显式指定，但仍受白名单约束。
4. 每次 Effective scope 都写入 `effective_scopes` 审计；越界主题在发现阶段丢弃、读取阶段拒绝；Fact API 的 `topic_prefix` 与本地二次校验使用同一 scope。
5. 真机隔离探针：一次问题解析出 `openviking` + `6tisch-parallel-join` 两个 scope，分别召回 176 / 62 条事实，越界事实 0；没有注入、没有写账本。

## 2. 分层模型

| 层 | 来源 | 作用 |
|---|---|---|
| Allowed | `scope.projects` + session space | 可被授权的项目集合；未知项目永远不扩全库 |
| Session | `scope.scopeUri` / `scope.project` | 默认读取范围，也是未授权时的唯一范围 |
| Need | `need.scopeProject` 或任务文本 + 依据词 | 单条认知需求的跨项目依据 |
| Effective | `resolveEffectiveScopes()` | 实际参与检索的 scope 列表，写入审计 |

## 3. 配置

```json
{
  "scope": {
    "project": "openviking",
    "mode": "multi-project",
    "allowCrossProject": true,
    "projects": ["6tisch-parallel-join"],
    "maxCrossProjectScopes": 2,
    "crossProjectBasisRequired": true
  }
}
```

校验（`core/config/schema.mjs`）：`mode` 只能是 `single|multi-project`；`multi-project` 必须 `allowCrossProject=true`；`projects` 最多 8 条，每条必须落在同一 space 且 project 名与 URI 一致；`maxCrossProjectScopes` 1–3。

## 4. 实现

- `core/security/scope-policy.mjs`：`configuredScopes`、`resolveEffectiveScopes`、`scopeAllowed`；项目名做 ASCII 边界匹配，依据词在命中位置 ±60/80 字符窗口内检查。
- `core/retrieval/router.mjs`：`withScope(scopeUri)` 克隆 router，保持同一 client/budget，把 scope 校验绑定到目标目录。
- `core/runtime/app.mjs`：`recallFor` 解析 Effective scopes；单 scope 走原路径，多 scope 逐 scope 检索并合并；每个 scope 的 Fact API 请求使用自己的 `topic_prefix`。
- `core/select/grounding.mjs`：`scopeCompatible` 接受 `need.effectiveScopeUris`，禁止跨 scope 事实被当成本地事实。
- `core/retrieval/fact-api.mjs`：`searchFacts({ scopeUri })` 覆盖请求前缀；`toFacts` 用同一 scope 做记录复核。
- 审计：`effective_scopes` 记录每个 scope 的 project/uri/basis 与 denied 原因。

## 5. 真机探针

命令：`node eval/run-multi-project-probe.mjs`（真实 OpenViking 0.5.3，只读）。

问题：`对比 6tisch-parallel-join 项目的网络形成历史与当前项目的记忆架构`。

| scope | basis | topics | documents | facts | outOfScope | errors |
|---|---|---:|---:|---:|---:|---:|
| `openviking` | default | 5 | 5 | 176 | 0 | 0 |
| `6tisch-parallel-join` | task-basis | 4 | 4 | 62 | 0 | 0 |

结果文件 `eval/results/multi-project-scope.json`（SHA256 见 manifest）。探针只做检索与事实解析，不调用选择器、不注入、不写账本。

### 5.1 8 项目矩阵（2026-11-29）

8 个项目目录都是生产 topics 下真实存在的项目；每个项目以 single 模式各跑一次真实 `find`（top5、只读），再跑一次跨项目问题。

| 项目 | topics | facts | outOfScope | errors |
|---|---:|---:|---:|---:|
| 6tisch-battery-free | 4 | 125 | 0 | 0 |
| 6tisch-parallel-join | 5 | 55 | 0 | 0 |
| a-share | 4 | 94 | 0 | 0 |
| openviking | 5 | 243 | 0 | 0 |
| software-projects | 2 | 11 | 0 | 0 |
| sparklink-dev | 2 | 15 | 0 | 0 |
| sparklink-eval | 5 | 34 | 0 | 0 |
| tooling | 4 | 67 | 0 | 0 |

跨项目问题「对比 6tisch-parallel-join 与 6tisch-battery-free 的项目记忆架构和历史」解析为 session 6tisch-battery-free + task-basis 6tisch-parallel-join 两个 scope，分别 125 / 62 条事实，越界 0，errors 0。

负例（同一探针）：

| 用例 | 结果 |
|---|---|
| 问题写 openviking-2，白名单只有 openviking | 只解析 session scope，未把前缀当同项目 |
| 问题写 openviking2 | 同样不匹配 |
| 显式 scopeProject=not-allowlisted | 仅 session scope，denied not_allowlisted |
| 白名单条目指向另一个 space | 配置校验拒绝 |
| 项目名 .. | 配置校验拒绝 |

结果文件 `eval/results/multi-project-matrix.json`，SHA256 `626858f03691bc3f466acf44cd6e5fc55871a250222df1811e430817b81f674b`。这只证明 scope 解析与只读检索边界，不证明用户授权语义；生产默认仍是 single。

## 6. 测试

- `test/unit/scope-policy.test.mjs` 6/6：单项目默认；multi-project 必须授权；无依据词拒绝；未白名单不扩展；显式 scope 只认白名单；URI 形状。
- `test/integration/app.test.mjs` 新增 1 条：两个 scope 各检索一次、Effective 列表正确、beta 事实进入候选、审计含 `effective_scopes`。
- `test/unit/scope-policy.test.mjs` 8/8（新增 ASCII 边界与 8 条白名单上限）。
- 全量标准：316 tests / 307 pass / 9 skipped / 0 fail（2026-11-29 更新）。

## 7. 限制

1. 任务依据是**规则启发式**，不是语义授权；它只能证明“任务文本提出了跨项目问题”，不能证明用户有权访问另一个项目。服务端 ACL 仍是最终边界。
2. 8 项目矩阵覆盖了真实项目、sibling 前缀、未知项目、跨 space 与路径穿越；仍未测试中文项目名、项目重名、压缩后 scope 丢失，也未在 Shadow 中统计跨项目问题发生率与延迟。
3. 多 scope 每个 need 可能触发多次 Topic 检索；目前只受 `maxCrossProjectScopes` 与 HTTP 预算约束，没有单独的多项目延迟预算。
4. Fact API 多 scope 只是逐 scope 调用；没有做跨 scope 去重（不同项目的同义事实仍是两条）。
5. 生产默认仍 `single`，Active 未放行。

## 8. 下一步

1. 用 8 个真实项目做 scope 解析矩阵，验证“未知项目不扩全库”和 sibling-prefix 混淆。
2. 在 Shadow 中观察跨项目问题实际发生率与延迟。
3. 若要生产启用 multi-project，需要用户明确授权项目清单与任务依据规则。
