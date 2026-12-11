import { createNeed, mergeNeed, needKey } from "./model.mjs";
import { extractKnowledgeGaps, isTechnicalGapFocus } from "./task-frame.mjs";
import { isNonMemoryQuery, isStatusOnlyOutput } from "./signals.mjs";
import { stripVolatilePaths } from "./subject.mjs";
import { detectCondition, detectException, detectHedge, detectNegation, normalizeSpace, jaccardBigrams, bigramContainment } from "../util/text.mjs";
import { classifyTaskAsk, taskQuestion, deriveSubPropositions, explicitFocus } from "./task-intent.mjs";

// "只回答数字" / "只调用一次" are output or execution format instructions, not
// domain constraints. Keep the real constraint words (只能/只允许/必须/不能) while
// ignoring the bare "只/仅" prefix when it introduces an instruction verb.
const CONSTRAINT = /(不能|必须|只允许|禁止|务必|不得|只能|必须用|不要(?!重复|再|多次|添加|解释|说明|输出|打印|展示|回复|回答|给出|返回|推理|思考|分析|写)|仅(?!回答|输出|返回|给出|回复|说|调用|执行)|只(?!回答|输出|返回|给出|回复|说|需|要|调用|执行|在|是|有|会|能|为))/;
// A clause explicitly prefixed with "已知：" is supplied context, not a gap.
// Strip only that clause; a question or action after it still forms a need.
const KNOWN_CLAUSE = /(?:^|[。；;\n])\s*已知\s*[：:][^。；;\n]*/g;
function stripKnownClauses(text) {
  return String(text ?? "").replace(KNOWN_CLAUSE, " ");
}
const QUESTION = /(怎么|为什么|是否|能否|哪里|如何|什么|哪个|哪些|多少|吗[?？]|[?？])/;
// "检查 X 是否 Y" is an imperative action, not a knowledge question. Without
// this guard the R1 rule turns every verification instruction into a memory need.
const IMPERATIVE_CHECK = /^(检查|确认|查看|看看|验证|测试|运行|读取|列出|统计|跑|执行)/;
const HISTORY = /(上次|之前|原来|当时|前面提到|先前|以前)/;
// A command instruction can depend on a setting without asking a question.
// "use the default timeout" is a current-value gap, not a formatting choice;
// only known parameter words qualify so "use the defaults" stays inert.
const DEFAULT_PARAMETER = /(?:使用|用|按|采用|走)\s*(?:默认|缺省)(?:的)?\s*(超时|timeout|批(?:大小|次)|batch|并发|concurrent|重试|retry|max_tokens|token\s*上限)/i;
const DEFAULT_PARAMETER_ALIASES = [
  [/超时|timeout/i, "timeout"],
  [/批(?:大小|次)|batch/i, "batch"],
  [/并发|concurrent/i, "max_concurrent"],
  [/重试|retry/i, "max_retries"],
  [/max_tokens|token\s*上限/i, "max_tokens"]
];
function defaultParameterFocus(text) {
  const m = String(text ?? "").match(DEFAULT_PARAMETER);
  if (!m) return null;
  const token = m[1];
  for (const [pattern, name] of DEFAULT_PARAMETER_ALIASES) if (pattern.test(token)) return name;
  return null;
}
const CORRECTION = /(不对|不是|错了|我指的是|纠正)/;

// Parameter names are intentionally not entities (extractEntities drops them),
// so a question like "配置回读 timeout 的值是多少" would otherwise focus on the
// context label "配置回读". Prefer an explicit, recognizable attribute token.
const QUESTION_ATTRIBUTE = new Set([
  "timeout", "max_tokens", "max_concurrent", "max_input_tokens", "max_retries",
  "batch", "file_chars", "top_k", "topk", "parallel_slots", "num_parallel",
  "context_length", "commit_token_threshold", "recall_max_tokens",
  "capture_max_length", "capture_tool_max_chars"
]);

function questionAttributeName(question) {
  const m = String(question ?? "").match(/([A-Za-z][A-Za-z0-9_.-]{1,40})\s*(?=\s|$)/);
  if (!m) return null;
  const token = m[1];
  if (QUESTION_ATTRIBUTE.has(token.toLowerCase()) || /[_0-9]/.test(token) || token.length >= 12) return token;
  return null;
}

// A concrete attribute key, unlike questionAttributeName which may return an
// entity such as COM15. Only known attributes, snake_case keys and long
// technical identifiers qualify; a serial port or model name does not.
function questionAttributeKey(question) {
  const tokens = String(question ?? "").match(/[A-Za-z][A-Za-z0-9_.-]{1,40}/g) ?? [];
  for (const token of tokens) {
    if (QUESTION_ATTRIBUTE.has(token.toLowerCase())) return token;
    if (token.includes("_") || token.length >= 12) return token;
  }
  return null;
}

/** Infer the answer shape the user is asking for, not just "knowledge". */
export function inferQuestionGap(text) {
  const s = String(text ?? "");
  // A question about known limitations is a constraint/condition question, not
  // a request for a setting value. Without this ordering, "已知限制" matched the
  // generic "限制" parameter branch and a version fact could satisfy it (CASE-C).
  if (/(取值|上限|下限|阈值|参数|默认值|默认|配置项|配置|多少)/.test(s)) return "parameter";
  if (/(已知限制|有哪些限制|功能边界|职责边界|能力边界|未解决问题|运行限制|使用限制|已知问题|局限|边界是什么|限制是什么)/.test(s)) return "condition";
  if (/(版本|哪个版本|version|v\d+\.\d+)/i.test(s)) return "version";
  if (/(操作步骤|步骤|流程|怎么操作|如何操作)/.test(s)) return "step";
  if (/(在什么条件下|什么条件|哪些.*条件|条件.*哪些|前置条件|前提条件|前提|条件是什么|何时)/.test(s)) return "condition";
  if (/(失败的原因|失败原因|根因|为什么.*失败|为什么.*(?:无法|不能|打不开|开不了|报错)|为何.*(?:无法|不能|打不开)|报错原因)/.test(s)) return "failure_cause";
  if (/(反例|失败记录|失败情形|未验证)/.test(s)) return "counterexample";
  if (/(取值|上限|下限|阈值|参数|默认值|默认|配置|多少)/.test(s)) return "parameter";
  return "definition";
}

const RULES = [
  // R3: a blocking recovery need requires positive evidence that the failure is
  // domain-specific (device/protocol access), where project history plausibly
  // holds the procedure. An ordinary code bug is an execution observation, not
  // a knowledge gap; classifyToolFailure returns "unknown" for it and R17 below
  // may raise a *non-blocking* memory opportunity when it repeats.
  { id: "R3", kind: "recovery", gap: "failure_cause", blocking: true, test: (s) => s.type === "tool-result" && s.isError === true && s.failureClass === "domain" },
  { id: "R4", kind: "counterevidence", gap: "failure_cause", blocking: false, test: (s) => s.type === "tool-result" && s.repeated && s.isError === true && s.failureClass === "domain" },
  { id: "R17", kind: "recovery", gap: "failure_cause", blocking: false, test: (s) => s.type === "tool-result" && s.repeated === true && s.isError === true && s.failureClass === "unknown" },
  { id: "R2", kind: "constraint", gap: "condition", blocking: true, test: (s) => s.type === "user-message" && CONSTRAINT.test(stripKnownClauses(s.text)) },
  { id: "R12", kind: "counterevidence", gap: "counterexample", blocking: false, test: (s) => s.type === "user-message" && CORRECTION.test(s.text) },
  { id: "R7", kind: "knowledge", gap: "definition", blocking: false, test: (s) => s.type === "user-message" && HISTORY.test(s.text) },
  { id: "R1", kind: "knowledge", gap: "definition", blocking: false, test: (s) => s.type === "user-message" && QUESTION.test(s.text) && !isNonMemoryQuery(s.text) && !(IMPERATIVE_CHECK.test(String(s.text ?? "").trim()) && !/[?？]/.test(String(s.text ?? ""))) },
  { id: "R14", kind: "knowledge", gap: "parameter", blocking: true, test: (s) => s.type === "user-message" && DEFAULT_PARAMETER.test(s.text) },
  { id: "R5", kind: "knowledge", gap: "definition", blocking: false, test: (s) => s.type === "tool-start" && (s.newEntities?.length ?? 0) > 0 },
  { id: "R10", kind: "recovery", gap: "failure_cause", blocking: false, test: (s) => s.type === "tool-result" && s.empty && s.failureClass !== "routine" },
  { id: "R11", kind: "counterevidence", gap: "counterexample", blocking: false, test: (s) => s.type === "tool-result" && s.conflictsWithInjected },
  { id: "R9", kind: "recovery", gap: "condition", blocking: false, test: (s) => s.type === "compaction" },
  { id: "R13", kind: "knowledge", gap: "definition", blocking: false, test: (s) => s.type === "tool-result" && (s.successNovelty === true || s.successBinding === true) && !isStatusOnlyOutput(s.text) }
];

export class NeedDetector {
  constructor({ config, logger = null } = {}) {
    this.config = config;
    this.logger = logger;
  }
  knownStatements(st) {
    const out = [];
    for (const f of st.facts.values()) out.push(f.statement);
    for (const rec of st.injections.values()) for (const f of rec.facts ?? []) out.push(f.statement);
    return out;
  }
  /**
   * Failure signature: tool failures repeat verbatim or with volatile numbers
   * (`COM15` vs `COM16`, pids, timestamps) that must not create a new recovery
   * need every step. Digits/hex/paths collapse to placeholders.
   */
  failureSignature(text) {
    return normalizeSpace(String(text ?? "")
      .toLowerCase()
      .replace(/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}/g, "<uuid>")
      .replace(/(?:[a-z]:)?[\\/][^\s"']+/g, "<path>")
      .replace(/\b[0-9a-f]{8,}\b/g, "<hex>")
      .replace(/\d+/g, "<n>"))
      .slice(0, 200);
  }
  isDuplicateFailure(st, need) {
    const window = this.config.need?.failureDedupeSteps ?? 0;
    if (!window || need.kind !== "recovery" || !need.source?.signature) return null;
    const similarity = this.config.need?.failureSimilarity ?? 0.75;
    for (const existing of st.needs.values()) {
      if (existing.kind !== "recovery" || !existing.source?.signature) continue;
      if (!["open", "partially_satisfied"].includes(existing.status)) continue;
      if (existing.source.tool !== need.source.tool) continue;
      if (st.step - existing.createdAtStep > window) continue;
      if (jaccardBigrams(existing.source.signature, need.source.signature) >= similarity) return existing;
    }
    return null;
  }
  isNovel(st, text) {
    const s = normalizeSpace(text);
    if (!s) return false;
    for (const known of this.knownStatements(st)) {
      if (jaccardBigrams(s, known) >= 0.55) return false;
    }
    return true;
  }
  detect(stimulus, st) {
    const drafts = [];
    for (const rule of RULES) {
      const successObservation = this.config?.need?.successfulToolObservation;
      const successObservationOn = successObservation === true || successObservation === "strict" || successObservation === "all";
      if (rule.id === "R13" && !successObservationOn) continue;
      if (rule.id === "R13" && successObservation === "strict" && (stimulus.investigative !== true || stimulus.successBinding !== true)) continue;
      let hit = false;
      try { hit = rule.test(stimulus); } catch { hit = false; }
      if (!hit) continue;
      // A task book's constraints (budget, safety, acceptance) are known
      // execution constraints, not unknown knowledge gaps.
      if (rule.id === "R2" && stimulus.taskFrame?.taskBook) continue;
      const text = normalizeSpace(stimulus.text ?? "");
      if (!text && stimulus.type !== "compaction") continue;
      if (rule.kind === "knowledge" && !this.isNovel(st, text)) continue;
      const entities = stimulus.entities ?? [];
      // P2: classify what the user is deciding. A capability/mechanism/decision
      // question is not a request for a dictionary definition, and a long
      // compound prompt with no honest decision object must not be forced into
      // one (task-level uncertainty is allowed).
      const intent = rule.id === "R1" ? classifyTaskAsk(text, st.decisionFrame ?? null) : null;
      if (rule.id === "R1" && !intent?.askKind && text.length > 160) continue;
      // Workspace paths locate a file; they are not the knowledge subject and
      // must not become a focus/attribute for a recovery or observation need.
      const fallbackQuestion = stripVolatilePaths(stimulus.question ?? text.slice(0, 600));
      const question = intent?.question
        ? intent.question
        : rule.id === "R1" ? (taskQuestion(st.decisionFrame, intent) || fallbackQuestion) : fallbackQuestion;
      const frame = st.decisionFrame ?? null;
      // A successful observation is not a question: its text is machine output
      // (source listings, skill bodies) and often contains words like "失败" or
      // "反例" that would fabricate a counterexample gap. Attribute the gap to
      // the task objective instead, and keep the observation identifier as a
      // fallback only when no task subject exists.
      const gapSource = rule.id === "R13" && frame?.objective ? frame.objective : question;
      const gapType = intent?.gap ? intent.gap
        : rule.id === "R14" ? "parameter"
          : rule.id === "R13" && /运行|执行|调用|刷|烧录|安装|部署/.test(String(frame?.objective ?? "")) ? "step"
            : rule.kind === "knowledge" ? inferQuestionGap(gapSource) : rule.gap;
      // A technical attribute name is a more useful focus than a product or
      // project owner: "OpenViking 的 commitTokenThreshold 是多少" must look up
      // commitTokenThreshold, while OpenViking is only the owner.  Prefer the
      // ASCII token after "的", then a clearly technical token (separator,
      // digit, or a long camelCase name); CJK owners otherwise stay first.
      const asciiEntities = entities.filter((entity) => /^[A-Za-z][A-Za-z0-9_.-]{2,}$/.test(String(entity)));
      // "Phase 4.2 查询用的 max_tokens" is about that phase, not about the
      // generic max_tokens setting, so a phase/version qualifier wins first.
      const phaseEntity = entities.find((entity) => /^Phase\s+\d/i.test(String(entity)) || /^v\d+\.\d+/i.test(String(entity)));
      const afterDe = String(question).match(/(?<![用所需])的\s*([A-Za-z][A-Za-z0-9_.-]{2,})/)?.[1];
      const technicalAttribute = afterDe && asciiEntities.includes(afterDe)
        ? afterDe
        : asciiEntities.find((entity) => /[_0-9.]/.test(entity) || String(entity).length >= 12) ?? null;
      const binding = rule.id === "R13" ? stimulus.bindings?.[0] ?? null : null;
      const bindingKey = binding?.key ?? (rule.id === "R13" ? stimulus.disclosure?.key : null);
      // A successful command often reports a generic slot, e.g. serial_port=COM15.
      // The identifier is the subject, not the slot name, so prefer the value.
      const deviceBinding = (stimulus.bindings ?? []).find((b) => /^(?:device(?:_id|_batch)?|batch)$/i.test(b.key) && /^[A-Za-z0-9_.:-]{3,}$/.test(b.value));
      const revBinding = (stimulus.bindings ?? []).find((b) => /^(?:rev|revision)$/i.test(b.key) && /^[A-Za-z0-9_.:-]+$/.test(b.value));
      const bindingFocus = deviceBinding && revBinding
        ? deviceBinding.value + " rev " + revBinding.value
        : binding && /^(?:serial_?port|port|device(?:_id|_batch)?|batch|build_?stamp|stamp)$/i.test(binding.key) && /^[A-Za-z0-9_.:-]{3,}$/.test(binding.value)
          ? binding.value
          : null;
      const defaultParameter = rule.id === "R14" ? defaultParameterFocus(text) : null;
      const focus = defaultParameter ?? bindingFocus ?? bindingKey ?? (rule.id === "R13" ? frame?.entities?.[0]?.value : null) ?? phaseEntity ?? technicalAttribute ?? questionAttributeName(question) ?? entities[0] ?? frame?.entities?.[0]?.value ?? null;
      const structure = {
        focus,
        // A task intent owns the answer shape (e.g. capability -> condition).
        // Never use the tool name or a stack-frame token as the attribute.
        requiredAttribute: defaultParameter
          ?? (intent?.askKind ? gapType : rule.id === "R13" ? gapType : questionAttributeKey(question) ?? gapType),
        conditions: frame?.constraints ?? [],
        evidenceRequired: rule.kind === "counterevidence" ? "counterexample" : rule.kind === "recovery" ? "failure_evidence" : "answer",
        defaultParameter: Boolean(defaultParameter),
        goal: frame?.objective ?? null,
        decisionId: frame?.decisionKey ?? null,
        askKind: intent?.askKind ?? null,
        decisionObject: intent?.decisionObject ?? null,
        uncertain: Boolean(rule.id === "R1" && !intent?.askKind && !defaultParameter && text.length > 120)
      };
      const need = createNeed({
        id: st.nextId("need"),
        kind: rule.kind,
        question,
        entities,
        gap: { type: gapType, description: stimulus.gapDescription ?? text.slice(0, 120) },
        blocking: rule.blocking || (rule.id === "R13" && this.config?.need?.successObservationBlocking === true && stimulus.successBinding === true),
        confidence: stimulus.confidence ?? (rule.blocking ? 0.8 : 0.6),
        ruleId: rule.id,
        epoch: st.epoch,
        step: st.step,
        scopeUri: this.config.scope.scopeUri,
        decision: frame,
        structure,
        origin: rule.id === "R17" || rule.id === "R4" ? "memory_opportunity"
          : rule.id === "R1" || rule.id === "R7" || rule.id === "R12" || rule.id === "R14" ? "knowledge_gap"
            : rule.id === "R2" ? "knowledge_gap" : "execution_problem",
        memoryBasis: rule.id === "R3" || rule.id === "R4" ? { kind: "domain_failure", basis: stimulus.failureBasis ?? "device_access", blockingEvidence: true }
          : rule.id === "R17" ? { kind: "repeated_unknown_failure", blockingEvidence: false, note: "repetition is a hint, not proof; no injection authority" }
            : rule.id === "R10" ? { kind: "empty_observation", blockingEvidence: false }
              : rule.id === "R1" || rule.id === "R15" ? { kind: "explicit_task_ask", askKind: intent?.askKind ?? null, blockingEvidence: false } : null,
        taskGeneration: st.taskModel?.taskGeneration ?? st.taskGeneration ?? 0,
        source: {
          type: stimulus.type,
          tool: stimulus.tool ?? null,
          // Only tool failures get a signature; user questions must not be merged.
          signature: stimulus.type === "tool-result" && rule.kind === "recovery" ? this.failureSignature(text) : null
        }
      });
      // P2.1: a capability/mechanism/decision judgement is supported by several
      // necessary sub-propositions, not by one definition. Keep the parent as a
      // bookkeeping Need (never selected) and let each sub-proposition be
      // covered by its own fact.
      if (rule.id === "R1" && intent?.askKind) {
        const subFocus = explicitFocus(entities, need.structure?.focus) ?? need.structure?.focus;
        const subs = deriveSubPropositions({ askKind: intent.askKind, decisionObject: intent.decisionObject, focus: subFocus });
        if (subs.length && subFocus) {
          // Keep the explicit entity; "它能否…" is not a usable question.
          if (/^它/.test(need.question)) need.question = subFocus + need.question.slice(1);
          need.structure = {
            ...need.structure,
            focus: subFocus,
            compound: true,
            subNeedIds: [],
            askKind: intent.askKind,
            decisionObject: intent.decisionObject
          };
          need.layer = "task";
          need.persistent = true;
          need.blocking = false;
          const ids = [];
          for (const sub of subs) {
            const child = createNeed({
              id: st.nextId("need"),
              kind: "knowledge",
              question: sub.question,
              entities: [...new Set([subFocus, ...entities].filter(Boolean))].slice(0, 20),
              gap: { type: sub.gap, description: "sub-proposition:" + sub.role },
              blocking: false,
              confidence: 0.6,
              ruleId: "R1-sub",
              epoch: st.epoch,
              step: st.step,
              scopeUri: this.config.scope.scopeUri,
              decision: frame,
              structure: {
                focus: subFocus,
                requiredAttribute: sub.gap,
                conditions: frame?.constraints ?? [],
                evidenceRequired: "answer",
                goal: frame?.objective ?? null,
                decisionId: frame?.decisionKey ?? null,
                askKind: intent.askKind,
                decisionObject: intent.decisionObject,
                subRole: sub.role,
                compoundOf: need.id,
                uncertain: false
              },
              origin: "knowledge_gap",
              memoryBasis: { kind: "compound_sub_proposition", askKind: intent.askKind, role: sub.role, blockingEvidence: false },
              taskGeneration: st.taskModel?.taskGeneration ?? st.taskGeneration ?? 0,
              source: { type: stimulus.type, compoundOf: need.id, subRole: sub.role }
            });
            ids.push(child.id);
            drafts.push(child);
          }
          need.structure.subNeedIds = ids;
          drafts.push(need);
          continue;
        }
      }
      drafts.push(need);
    }
    // R15: an explicit task-level statement that a fact is omitted and must be
    // retrieved. This is the same Need model, not a second memory agent. The
    // task layer and persistent flag keep it from being displaced by an
    // ordinary file-not-found recovery need later in the turn.
    if (stimulus.type === "user-message") {
      const gaps = stimulus.knowledgeGaps ?? extractKnowledgeGaps(stimulus.text);
      const frame = st.decisionFrame ?? null;
      for (const gap of gaps) {
        const focus = gap.focus ?? null;
        // Instructions and task titles are not technical subjects.
        if (!focus || !isTechnicalGapFocus(focus)) continue;
        if (/^(使用|请|必须|需要|保持|不得|禁止|可以|本轮|这是|该)/.test(String(gap.sentence ?? ""))) continue;
        if (/(本轮|这是|必要条件|验收|预算|不得|禁止|必须)/.test(String(focus))) continue;
        if (stimulus.taskFrame?.taskBook && !/(缺少|缺失|未提供|没有给出|不再|未包含)/.test(String(gap.sentence ?? ""))) continue;
        const entities = [...new Set([focus, ...(stimulus.entities ?? [])].filter(Boolean))].slice(0, 20);
        const gapIntent = classifyTaskAsk(gap.sentence, frame ?? null);
        drafts.push(createNeed({
          id: st.nextId("need"),
          kind: "knowledge",
          question: gapIntent?.question ?? gap.sentence,
          entities,
          gap: { type: gapIntent?.gap ?? gap.gap ?? "definition", description: gap.sentence.slice(0, 200) },
          blocking: true,
          confidence: 0.85,
          ruleId: "R15",
          epoch: st.epoch,
          step: st.step,
          scopeUri: this.config.scope.scopeUri,
          decision: frame,
          layer: "task",
          persistent: true,
          structure: {
            focus,
            requiredAttribute: gapIntent?.askKind ? (gapIntent.gap ?? "condition") : gap.attribute ?? gap.gap ?? "definition",
            conditions: frame?.constraints ?? [],
            evidenceRequired: "answer",
            goal: frame?.objective ?? null,
            decisionId: frame?.decisionKey ?? null,
            askKind: gapIntent?.askKind ?? null,
            decisionObject: gapIntent?.decisionObject ?? null,
            uncertain: Boolean(!gapIntent?.askKind)
          },
          origin: "knowledge_gap",
          memoryBasis: { kind: "explicit_task_ask", askKind: gapIntent?.askKind ?? null, blockingEvidence: false },
          taskGeneration: st.taskModel?.taskGeneration ?? st.taskGeneration ?? 0,
          source: { type: "user-message", explicitKnowledgeGap: true, gapSentence: gap.sentence }
        }));
      }
    }
    return drafts;
  }
  admit(st, need) {
    // Semantic duplicate: the same task generation, focus and question are one
    // knowledge need even when different rules produced different gap kinds.
    // Keep the distinct evidence requirements on one slot instead of four.
    if (need.structure?.focus) {
      const focus = normalizeSpace(need.structure.focus).toLowerCase();
      for (const existing of st.needs.values()) {
        if (existing.status !== "open" && existing.status !== "partially_satisfied") continue;
        if ((existing.taskGeneration ?? 0) !== (need.taskGeneration ?? 0)) continue;
        // Dedup applies to knowledge-shaped gaps. Recovery/observation Needs
        // are execution events with different evidence and must not be merged.
        const MERGEABLE = new Set(["knowledge", "constraint", "counterevidence"]);
        if (!MERGEABLE.has(existing.kind) || !MERGEABLE.has(need.kind)) continue;
        // A compound parent and its role-specific children share the quoted
        // question but need different evidence; never merge them.
        if (existing.structure?.compound || need.structure?.compound) continue;
        if (existing.structure?.subRole || need.structure?.subRole) continue;
        if (existing.ruleId === "R1-sub" || need.ruleId === "R1-sub") continue;
        if (normalizeSpace(existing.structure?.focus ?? "").toLowerCase() !== focus) continue;
        const similarity = bigramContainment(existing.question ?? "", need.question ?? "");
        if (similarity >= 0.85) {
          mergeNeed(existing, need, st.step);
          existing.structure.evidenceKinds = [...new Set([
            ...(existing.structure?.evidenceKinds ?? []),
            existing.gap?.type, need.gap?.type, need.kind
          ].filter(Boolean))];
          existing.mergedRules = [...new Set([...(existing.mergedRules ?? [existing.ruleId]), need.ruleId])];
          return { admitted: false, reason: "semantic_duplicate", existing: existing.id };
        }
      }
    }
    const duplicate = this.isDuplicateFailure(st, need);
    if (duplicate) return { admitted: false, reason: "duplicate_failure", existing: duplicate.id };
    // The same decision/entity/attribute is one knowledge gap even if two
    // stimuli phrase it differently (for example a user constraint and a tool
    // error that both ask for the same condition). Merge instead of creating
    // a second need that would cause a duplicate retrieval.
    if (need.structure?.decisionId && need.structure?.focus) {
      for (const existing of st.needs.values()) {
        if (existing.status !== "open") continue;
        if (existing.kind !== need.kind) continue;
        if ((existing.layer ?? "local") !== (need.layer ?? "local")) continue;
        const sameDecision = existing.structure?.decisionId === need.structure.decisionId;
        const sameGoal = Boolean(existing.structure?.goal) && existing.structure.goal === need.structure.goal;
        if (!sameDecision && !sameGoal) continue;
        if (normalizeSpace(existing.structure?.focus) !== normalizeSpace(need.structure.focus)) continue;
        if ((existing.structure?.requiredAttribute ?? existing.gap.type) !== (need.structure.requiredAttribute ?? need.gap.type)) continue;
        mergeNeed(existing, need, st.step);
        return { admitted: false, reason: "merged", existing: existing.id };
      }
    }
    const key = needKey(need);
    for (const existing of st.needs.values()) {
      if (existing.status !== "open") continue;
      if (needKey(existing) !== key) continue;
      if (st.step - existing.createdAtStep <= (this.config.need?.debounceSteps ?? 3)) return { admitted: false, reason: "debounced" };
    }
    const open = [...st.needs.values()].filter((n) => n.status === "open");
    // A compound parent is bookkeeping; a memory opportunity has no injection
    // authority. Neither may consume a blocking/task Need slot.
    const capacityUsed = open.filter((n) => !n.structure?.compound && n.origin !== "memory_opportunity").length;
    if (capacityUsed >= (this.config.need?.maxOpen ?? this.config.limits.maxNeeds)) return { admitted: false, reason: "cap" };
    if (st.turnNewNeeds >= this.config.budgets.needThrottlePerTurn && !need.blocking && !need.structure?.compoundOf && need.origin !== "memory_opportunity") {
      return { admitted: false, reason: "throttle" };
    }
    st.needs.set(need.id, need);
    st.turnNewNeeds++;
    return { admitted: true };
  }
  detectAndAdmit(stimulus, st) {
    const admitted = [];
    for (const need of this.detect(stimulus, st)) {
      const r = this.admit(st, need);
      if (r.admitted) admitted.push(need);
      else this.logger?.("need_rejected", { need: need.id, rule: need.ruleId, reason: r.reason, existing: r.existing ?? null });
    }
    return admitted;
  }
}