# J2 真实任务先导：启动门阻塞报告

状态：**BLOCKED_AT_LAUNCH_GATE / 0 TASK RUNS / 0 COMPLETION CALLS**  
生成时间：2026-12-07T15:35:00Z  
边界：生产 1934/1939 未连接；未恢复 1939；未删除或重放生产 pending；J3 未授权。

## 1. 结论

J2 的 8 次四臂任务运行**没有启动**。启动门在真实语义索引准备阶段失败：批准 5 次本地 embedding，实际发生 **29 次 Ollama bge-m3 请求**（5 次显式 3 事实 + 2 预检查询，24 次 OpenViking 首次创建系统目录时自动向量化目录元数据）。

因此本报告不提供任务成功率、记忆收益、四臂配对或因果结论。任何“J2 已运行”的说法都不成立。

## 2. 已完成且可验证

- **J1 认识状态升级收紧**：prewrite_guard.epistemic_verification_changed 从 info 改为 review，要求来源绑定与权限。原生 C 案例（把 F903 标签改为“工具实际观察”）现在失败：
  - error：prewrite_guard:review_semantic:semantic metadata change requires review
  - Topic 正文未变，F903 标签保持“用户报告，未独立核验”。
  - 证据：result_C.json 1,793 B，sha256 5E0B1753505F8863B645A37D26A4C2DB35FF68ECF081D221A0366E4936068D45。
- **A/B 正控制仍通过**：
  - A 新增 F904，completed；结果 result_A.json 2,985 B，sha256 A7F79D26CACE6EEA01FC822EAA108779856BD9D2D9185841C3983656DF5989D3。
  - B 给 F902 追加 〈证据：M900.P0〉，completed；结果 result_B.json 2,940 B，sha256 D3A05FAC41051E10684A82A1B6734CEE4FF2528CC819F643D6E5B97CF4388559。
  - 删除/迁移仍不放开原生调用；仅保留 4/4 单元级检查。
- **真实语义索引已建立**：3 条 RFC 6550 DAO-ACK 事实、3 个 bge-m3 1024 维向量、hybrid FactIndex，manifest 见 docs/joint/j2/semantic_index/manifest.json。
- **B 官方后端预检查通过**：隔离 OpenViking 1971 对 2 个预检查询返回 3 条知识；QJ2-001 首选 FJ2-001（score 0.8879），QJ2-002 首选 FJ2-003（score 0.8732）。这是 /api/v1/search/find 检索预检查，不是 DSH 任务运行。
- **C/D 检索预检查通过**：2ad8d3e 与当前 7671f0e 的 FactIndex 都能加载同一索引并返回正确首选；见 J2_ARM_RUNTIME_SMOKE.json。
- **任务与 judge 冻结**：T3 10 项，seed 0/10、reference 10/10；T6 6 项，seed 0/6、reference 6/6；身份匹配、无 skipped。冻结清单 J2_FREEZE.json，聚合 sha256 9f837a0031e2b957eaf99234fae3dc835657e892bcf1a4553a6e42888a7932ee。

## 3. 预算超限（阻塞原因）

批准：5 次 embedding（m06850 §2/§7）。实际：

| 项目 | 次数 |
|---|---:|
| 3 条事实 + 2 条预检查询（显式） | 5 |
| OpenViking 系统目录元数据自动向量化 | 24 |
| **Ollama embedding 请求合计** | **29** |
| 命中预计算向量的桥接查询（不发模型） | 8 |
| completion 模型请求 | 0 |

原因：隔离 OpenViking 1971 第一次创建 user/joint/memories、privacy、peer、skills 等目录时，会为目录 abstract/overview 自动调用 embedding。embed bridge 的 J2_STRICT_SETUP=1 在该窗口之后才启用，导致 24 次未被预计算的目录文本直接转发到 Ollama。

这不是“把 5 次用完”，而是**超出 5 次批准上限 24 次**。没有暗中追加，也没有把目录请求伪记为 0。

证据：
- J2_EMBEDDING_OVERRUN.json
- docs/joint/j2/semantic_index/embedding_ledger.json（5 次显式调用）
- docs/joint/j2/semantic_index/runtime_embedding_ledger.jsonl（24 次 runtime_ollama + 8 次缓存命中）
- D:/OpenVikingData/_work/j2-e2e/logs/server.log

## 4. 为什么没有继续跑 8 次

m06850 §11 规定：任一关键条件失败则停止相应启动；§2 规定不得自行扩大实验规模。embedding 预算属于已批准硬上限，29 > 5。继续跑任务会把一次已超限的索引准备包装成“合规实验”，并使后续成本归因不可信。

所以：
- 8 次任务运行：**0 次启动**。
- completion 模型请求：**0 次**。
- 任务成功、记忆收益、D 优于 C、B 官方 Recall 的任务级效果：**均未建立**。
- B/C/D 的检索预检查不能替代任务级结果。

## 5. 解除阻塞所需

1. 对 24 次目录元数据 embedding 给出明确授权或新的预算口径；或改为不自动向量化系统目录的隔离后端。
2. 在真实模型请求入口接入预算网关（reserve / settle / unknown 计费），覆盖 20 steps、25 tools、12 recalls、prompt/completion 分别计数和墙钟截断。
3. 用 T3/T6 冻结工作区、隐藏 judge 与四臂独立配置完成一次 A/B/C/D smoke，再启动 8 次串行运行。
4. 运行后由外部 judge 判定工作区，不以 Agent 自报完成作为成功。

## 6. 未改变的生产边界

- 未连接生产 1934，未恢复 1939，未写生产 Topic/Registry/Capture/pending。
- 未部署 Guard 补丁，未启用生产 Worker Executor、Active、Tier2/L2、Canary 或 V4。
- P4-B 仍 PARTIAL；J3 未授权。
- J1 继续为有限能力 PARTIAL，不宣称完整自然语义演化。

## 7. 证据哈希

- J2_FREEZE.json：冻结 23 个任务/语料/judge/索引文件，aggregate 9f837a0031e2b957eaf99234fae3dc835657e892bcf1a4553a6e42888a7932ee。
- J2_EMBEDDING_OVERRUN.json：29 次请求的完整分类。
- J2_TASK_CAUSAL_RESULT.json：status blocked_at_launch_gate，taskRunsStarted 0，completionModelCalls 0。
- J2_ARM_RUNTIME_SMOKE.json：B/C/D 检索预检查，明确标注不是任务运行。
