window.__ModuleLoader__.load({
  id: "dsh-memory-reflex",
  factory: (require) => {
    const React = require("react");
    const h = React.createElement;

    const STATUS_PATH = "/reflex/runtime/status";
    const TOGGLE_PATH = "/reflex/runtime/toggle";
    const CHAIN = [
      ["needGenerated", "Need 生成"],
      ["recallTriggered", "Recall"],
      ["candidatesFound", "Candidate"],
      ["passedFilter", "Filter"],
      ["selected", "Selection"],
      ["serialized", "Serialization"],
      ["inRequest", "Model Request"]
    ];
    const TONE = {
      done: { fg: "var(--dsw-alias-label-primary)", bg: "color-mix(in srgb, var(--dsw-alias-accent, #2f9e44) 16%, transparent)", bd: "var(--dsw-alias-accent, #2f9e44)" },
      empty: { fg: "var(--dsw-alias-label-primary)", bg: "color-mix(in srgb, var(--dsw-alias-label-tertiary, #999) 12%, transparent)", bd: "var(--dsw-alias-border-l2)" },
      rejected: { fg: "var(--dsw-alias-label-error, #c92a2a)", bg: "color-mix(in srgb, var(--dsw-alias-label-error, #c92a2a) 10%, transparent)", bd: "color-mix(in srgb, var(--dsw-alias-label-error, #c92a2a) 55%, transparent)" },
      not_run: { fg: "var(--dsw-alias-label-tertiary)", bg: "transparent", bd: "var(--dsw-alias-border-l2)" },
      simulated: { fg: "var(--dsw-alias-label-secondary)", bg: "color-mix(in srgb, var(--dsw-alias-label-tertiary, #999) 10%, transparent)", bd: "var(--dsw-alias-border-l2)" }
    };
    const TONE_LABEL = { done: "完成", empty: "无候选", rejected: "未通过", not_run: "未执行", simulated: "Shadow 模拟" };

    const css = {
      root: { display: "inline-flex", alignItems: "center", gap: "6px", position: "relative" },
      button: {
        height: "calc(26px + var(--dsh-content-font-delta, 0px))",
        border: "0.5px solid var(--dsw-alias-border-l2)",
        borderRadius: "var(--dsw-radius-sm)",
        background: "transparent",
        color: "var(--dsw-alias-label-secondary)",
        font: "inherit",
        fontSize: "calc(var(--dsh-content-font-size-secondary, 13px) - 1px)",
        padding: "0 9px",
        display: "inline-flex",
        alignItems: "center",
        gap: "6px",
        cursor: "pointer"
      },
      dot: (on) => ({
        width: 7, height: 7, borderRadius: "50%",
        background: on ? "var(--dsw-alias-accent, #2f9e44)" : "var(--dsw-alias-label-tertiary, #999)",
        boxShadow: on ? "0 0 0 2px color-mix(in srgb, var(--dsw-alias-accent, #2f9e44) 18%, transparent)" : "none"
      }),
      panel: {
        position: "absolute", bottom: "calc(100% + 8px)", right: 0, zIndex: 1100,
        width: "min(600px, calc(100vw - 24px))",
        maxHeight: "min(74vh, 720px)", overflow: "auto",
        background: "var(--dsw-specific-menu, var(--dsw-alias-bg-layer-1, #fff))",
        border: "0.5px solid var(--dsw-alias-border-l2)",
        borderRadius: "var(--dsw-radius-lg)",
        boxShadow: "var(--dsw-elevation-prominent, 0 8px 30px rgba(0,0,0,.16))",
        color: "var(--dsw-alias-label-secondary)",
        padding: "12px 14px", fontSize: "12px", lineHeight: "18px",
        textAlign: "left"
      },
      titleRow: { display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: "12px", marginBottom: "8px" },
      title: { color: "var(--dsw-alias-label-primary)", fontWeight: 600, fontSize: "13px" },
      hint: { color: "var(--dsw-alias-label-tertiary)", fontSize: "11px" },
      notice: {
        borderRadius: "6px", padding: "7px 9px", margin: "7px 0",
        fontSize: "11px", lineHeight: "17px",
        color: "var(--dsw-alias-label-primary)",
        background: "color-mix(in srgb, var(--dsw-alias-accent, #2f9e44) 9%, transparent)",
        border: "0.5px solid color-mix(in srgb, var(--dsw-alias-accent, #2f9e44) 35%, transparent)"
      },
      warning: {
        borderRadius: "6px", padding: "7px 9px", margin: "7px 0",
        fontSize: "11px", lineHeight: "17px",
        color: "var(--dsw-alias-label-primary)",
        background: "color-mix(in srgb, #e8590c 9%, transparent)",
        border: "0.5px solid color-mix(in srgb, #e8590c 38%, transparent)"
      },
      error: { color: "var(--dsw-alias-label-error, #c92a2a)" },
      rule: { borderTop: "0.5px solid var(--dsw-alias-border-l2)", margin: "10px 0" },
      attempt: { border: "0.5px solid var(--dsw-alias-border-l2)", borderRadius: "6px", padding: "8px 9px", margin: "8px 0", background: "var(--dsw-alias-bg-module-platform, rgba(0,0,0,.018))" },
      attemptHead: { display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: "8px", flexWrap: "wrap" },
      mono: { fontFamily: "ui-monospace, SFMono-Regular, Consolas, monospace", fontSize: "10px", overflowWrap: "anywhere" },
      badge: (tone) => ({ display: "inline-flex", alignItems: "center", gap: "3px", padding: "0 5px", borderRadius: "4px", fontSize: "10px", lineHeight: "16px", whiteSpace: "nowrap", color: tone.fg, background: tone.bg, border: "0.5px solid " + tone.bd }),
      chain: { display: "grid", gridTemplateColumns: "repeat(7, minmax(0, 1fr))", gap: "3px", margin: "8px 0 4px" },
      stage: (status) => Object.assign({ borderRadius: "4px", padding: "3px 2px", textAlign: "center", fontSize: "10px", lineHeight: "14px", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }, css.badge(TONE[status] || TONE.not_run)),
      need: { border: "0.5px solid var(--dsw-alias-border-l2)", borderRadius: "6px", padding: "8px 9px", margin: "8px 0", background: "var(--dsw-alias-bg-layer-1, transparent)" },
      needHead: { display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: "8px" },
      needTitle: { color: "var(--dsw-alias-label-primary)", fontWeight: 500, fontSize: "12px", overflowWrap: "anywhere" },
      grid: { display: "grid", gridTemplateColumns: "92px minmax(0, 1fr)", gap: "3px 9px", margin: "7px 0 0" },
      dt: { color: "var(--dsw-alias-label-tertiary)", margin: 0, fontSize: "11px" },
      dd: { margin: 0, minWidth: 0, overflowWrap: "anywhere", fontSize: "11px" },
      pre: { margin: "5px 0 0", padding: "7px", maxHeight: "220px", overflow: "auto", borderRadius: "4px", background: "var(--dsw-alias-bg-module-platform, rgba(0,0,0,.04))", fontFamily: "ui-monospace, SFMono-Regular, Consolas, monospace", fontSize: "10px", lineHeight: "1.45", whiteSpace: "pre-wrap", overflowWrap: "anywhere" },
      candidate: { borderTop: "0.5px dashed var(--dsw-alias-border-l2)", padding: "7px 0 2px", marginTop: "7px" },
      candHead: { display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: "8px", flexWrap: "wrap" },
      statement: { margin: "4px 0", color: "var(--dsw-alias-label-primary)", fontSize: "11px", lineHeight: "17px", whiteSpace: "pre-wrap", overflowWrap: "anywhere" },
      small: { fontSize: "10px", color: "var(--dsw-alias-label-tertiary)", overflowWrap: "anywhere" },
      details: { marginTop: "6px" },
      summary: { cursor: "pointer", color: "var(--dsw-alias-label-secondary)", fontSize: "10px", userSelect: "none" },
      empty: { color: "var(--dsw-alias-label-tertiary)", fontSize: "11px", margin: "5px 0" },
      tabs: { display: "flex", gap: "4px", margin: "8px 0 2px", flexWrap: "wrap" },
      tab: { border: "0.5px solid var(--dsw-alias-border-l2)", borderRadius: "4px", background: "transparent", color: "var(--dsw-alias-label-secondary)", font: "inherit", fontSize: "10px", padding: "3px 7px", cursor: "pointer" },
      tabActive: { background: "color-mix(in srgb, var(--dsw-alias-accent, #2f9e44) 12%, transparent)", borderColor: "color-mix(in srgb, var(--dsw-alias-accent, #2f9e44) 50%, transparent)", color: "var(--dsw-alias-label-primary)" },
      linkButton: { border: 0, background: "transparent", color: "var(--dsw-alias-accent, #2f9e44)", font: "inherit", padding: 0, cursor: "pointer", textDecoration: "underline" },
      section: { borderTop: "0.5px solid var(--dsw-alias-border-l2)", padding: "8px 0", marginTop: "2px" },
      sectionTitle: { color: "var(--dsw-alias-label-primary)", fontWeight: 600, fontSize: "11px", marginBottom: "5px" },
      row: { display: "grid", gridTemplateColumns: "88px minmax(0, 1fr)", gap: "3px 8px", fontSize: "11px", margin: "3px 0" },
      key: { color: "var(--dsw-alias-label-tertiary)" },
      value: { color: "var(--dsw-alias-label-secondary)", minWidth: 0, overflowWrap: "anywhere", whiteSpace: "pre-wrap" },
      list: { margin: "4px 0 0", paddingLeft: "16px", color: "var(--dsw-alias-label-secondary)", fontSize: "11px" }
    };

    function fmtTime(value) {
      if (!value) return "unavailable";
      try { return new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit" }).format(new Date(value)); }
      catch { return String(value); }
    }
    function present(value) { return value !== null && value !== undefined && value !== ""; }
    function text(value, fallback = "unavailable") { return present(value) ? String(value) : fallback; }
    function listText(value, fallback = "无") {
      const items = Array.isArray(value) ? value.filter((v) => present(v)) : [];
      return items.length ? items.join("、") : fallback;
    }
    function shortId(value) {
      const s = text(value);
      if (s.length <= 30) return s;
      return s.slice(0, 14) + "…" + s.slice(-10);
    }
    function fmtScore(value) {
      return Number.isFinite(value) ? Number(value).toFixed(3) : "unavailable";
    }
    function raw(value) {
      try { return JSON.stringify(value, null, 2); } catch { return "unavailable"; }
    }
    async function fetchJson(url, options) {
      const response = await fetch(url, Object.assign({ credentials: "same-origin" }, options));
      let body = null;
      try { body = await response.json(); } catch { body = null; }
      if (!response.ok) throw new Error((body && (body.error || body.message)) || ("HTTP " + response.status));
      return body;
    }

    function Badge({ tone, children }) { return h("span", { style: css.badge(TONE[tone] || TONE.not_run) }, children); }

    function Stage({ status, label, detail }) {
      return h("div", {
        style: css.stage(status),
        title: label + "：" + (TONE_LABEL[status] || status) + (detail ? "（" + detail + "）" : ""),
        "data-reflex-chain-stage": status
      }, label);
    }

    function Chain({ row }) {
      const statusFor = (key) => {
        if (key === "needGenerated") return "done";
        if (key === "recallTriggered") return row.chain.recallTriggered ? (row.recall && row.recall.error ? "rejected" : "done") : "not_run";
        if (key === "candidatesFound") return row.chain.candidatesFound ? (row.candidateCount > 0 ? "done" : "empty") : (row.recall ? "empty" : "not_run");
        if (key === "passedFilter") return row.chain.passedFilter ? "done" : (row.selectionRecorded ? "rejected" : "not_run");
        if (key === "selected") return row.shadowSimulated ? "simulated" : (row.selectionRecorded ? (row.chain.selected ? "done" : "rejected") : "not_run");
        if (key === "serialized") return row.serializationRecorded ? "done" : "not_run";
        if (key === "inRequest") return row.chain.inRequest ? "done" : "not_run";
        return "not_run";
      };
      return h("div", { style: css.chain }, CHAIN.map(([key, label]) =>
        h(Stage, { key, status: statusFor(key), label })
      ));
    }

    function Field({ label, children }) {
      return [h("dt", { key: "t", style: css.dt }, label), h("dd", { key: "d", style: css.dd }, children)];
    }

    function Candidate({ candidate }) {
      const passed = candidate.passed === true;
      const failed = candidate.passed === false;
      return h("div", { style: css.candidate, "data-reflex-candidate": candidate.id },
        h("div", { style: css.candHead },
          h("div", { style: css.needTitle }, h("span", { style: css.mono }, text(candidate.id)), " ", h("span", { style: css.small }, candidate.nativeId ? "native " + candidate.nativeId : "")),
          h("div", null,
            passed ? h(Badge, { tone: "done" }, "已通过 / 已选中") : failed ? h(Badge, { tone: "rejected" }, "未通过") : h(Badge, { tone: "not_run" }, "筛选状态 unavailable")
          )
        ),
        h("div", { style: css.statement }, text(candidate.statement, "unavailable（运行时未记录正文）")),
        h("div", { style: css.small },
          "Topic: ", text(candidate.topic), " · 来源: ", text(candidate.sourceUri)
        ),
        h("div", { style: css.small },
          "证据: ", text(candidate.evidenceLevel ?? candidate.evidenceStatus), " · 生命周期: ", text(candidate.lifecycleStatus), " · 相关性: ", fmtScore(candidate.relevance)
        ),
        h("div", { style: css.small },
          "适用条件: ", listText(candidate.conditions), " · 例外: ", listText(candidate.exceptions)
        ),
        h("div", { style: css.small },
          "未通过原因: ", text(candidate.filterReason),
          candidate.rejection && present(candidate.rejection.missing) ? " · missing: " + text(candidate.rejection.missing) : "",
          candidate.rejection && present(candidate.rejection.details) ? " · " + text(candidate.rejection.details) : ""
        ),
        h("details", { style: css.details },
          h("summary", { style: css.summary }, "原始 Candidate Fact JSON"),
          h("pre", { style: css.pre }, raw(candidate.raw))
        )
      );
    }

    function NeedCard({ row, defaultOpen, focused = false }) {
      const kindBits = [row.kind, row.layer, row.persistent ? "persistent" : null, row.blocking ? "blocking" : null].filter(Boolean);
      const style = focused ? Object.assign({}, css.need, { borderColor: "var(--dsw-alias-accent, #2f9e44)" }) : css.need;
      return h("details", { style, open: defaultOpen || focused, "data-reflex-need": row.id, "data-reflex-need-focused": focused ? "true" : "false" },
        h("summary", { style: { cursor: "pointer", listStyle: "none" } },
          h("div", { style: css.needHead },
            h("div", null,
              h("div", { style: css.needTitle }, text(row.gapDescription || row.question || row.gapType, "unavailable（无自然语言缺口）")),
              h("div", { style: css.small }, h("span", { style: css.mono }, row.id), " · ", listText(kindBits, "类型 unavailable"))
            ),
            h(Badge, { tone: row.chain.inRequest ? "done" : row.chain.selected ? "empty" : row.outcome === "runtime_off" || row.outcome === "pending" ? "not_run" : "rejected" },
              text(row.outcome, "unknown"))
          )
        ),
        h(Chain, { row }),
        row.shadowSimulated ? h("div", { style: css.warning }, "Shadow 模拟：选择结果仅用于评估，未序列化、未进入真实模型请求；第 4 步不计入真实注入。") : null,
        h("dl", { style: css.grid },
          Field({ label: "自然语言问题", children: text(row.question || row.gapDescription, "unavailable（运行时未记录提问文本）") }),
          Field({ label: "知识缺口", children: h("span", null, "类型 ", text(row.gapType), row.requiredAttribute ? "；需要属性 " + row.requiredAttribute : "") }),
          Field({ label: "Need 类型", children: listText(kindBits, "unavailable") }),
          Field({ label: "关联任务", children: text(row.task) }),
          Field({ label: "关联实体", children: listText(row.entities, "无") }),
          Field({ label: "生成依据", children: row.basis ? h("span", null,
            text(row.basis.type), row.basis.tool ? " · 工具 " + row.basis.tool : "", row.basis.isError ? " · 错误" : "",
            " · step " + text(row.basis.step), " · ", fmtTime(row.basis.at),
            h("div", { style: css.small }, text(row.basis.excerpt, "片段 unavailable"))
          ) : h("span", { style: css.small }, "unavailable（运行时未记录触发依据）") }),
          Field({ label: "生成时间", children: fmtTime(row.admittedAt) + " · 状态 " + text(row.status) }),
          Field({ label: "筛选结果", children: text(row.filterReason, row.chain.selected ? "已选中" : "unavailable") }),
          Field({ label: "选中 Fact", children: listText(row.selectedFactIds, "无") }),
          Field({ label: "请求关联", children: row.chain.inRequest ? ("request seq " + text(row.requestSeq) + " · message " + text(row.messageId)) : (row.shadowSimulated ? "Shadow 模拟，无真实请求" : "unavailable（尚未进入真实请求）") })
        ),
        h("div", { style: { marginTop: 8 } },
          h("div", { style: css.small }, row.recall || row.chain.candidatesFound
            ? "候选记忆（" + row.candidateCount + " 条；UI 最多显示 " + (row.candidates.length || 0) + " 条）"
            : "候选记忆：unavailable（Recall 未执行）"),
          row.candidates.length ? row.candidates.map((candidate) => h(Candidate, { key: candidate.id, candidate })) : h("div", { style: css.empty }, "无候选记录（未执行或运行时未记录）")
        ),
        h("details", { style: css.details },
          h("summary", { style: css.summary }, "原始 Need JSON"),
          h("pre", { style: css.pre }, raw(row.rawNeed))
        ),
        h("details", { style: css.details },
          h("summary", { style: css.summary }, "原始筛选结果 JSON（运行时记录值）"),
          h("pre", { style: css.pre }, raw({
            selectionRecorded: row.selectionRecorded,
            passedFilter: row.chain.passedFilter,
            selected: row.chain.selected,
            filterReason: row.filterReason,
            selectedFactIds: row.selectedFactIds,
            candidates: row.candidates.map((c) => ({
              id: c.id, passed: c.passed, selected: c.selected,
              filterReason: c.filterReason, relevance: c.relevance, rejection: c.rejection
            }))
          }))
        )
      );
    }

    function AttemptCard({ attempt, index, focusNeedId = null }) {
      const needs = Array.isArray(attempt.needs) ? attempt.needs : [];
      const shadow = attempt.mode === "shadow" || needs.some((n) => n.shadowSimulated);
      return h("div", { style: css.attempt, "data-reflex-attempt": attempt.id },
        h("div", { style: css.attemptHead },
          h("div", null,
            h("span", { style: { color: "var(--dsw-alias-label-primary)", fontWeight: 500 } }, "step " + text(attempt.step) + " · turn " + text(attempt.turn)),
            h("span", { style: css.small }, " · " + fmtTime(attempt.startedAt) + " · mode " + text(attempt.mode))
          ),
          h("div", null,
            shadow ? h(Badge, { tone: "simulated" }, "Shadow") : null,
            " ",
            h(Badge, { tone: needs.some((n) => n.chain.inRequest) ? "done" : attempt.outcome === "runtime_off" ? "not_run" : "empty" }, text(attempt.outcome))
          )
        ),
        needs.length ? needs.map((row, i) => {
          const focused = row.id === focusNeedId;
          return h(NeedCard, { key: row.id + ":" + focused, row, defaultOpen: index === 0 && i === 0, focused });
        }) : h("div", { style: css.empty }, "本次 step 无 Need 记录。"),
        h("details", { style: css.details },
          h("summary", { style: css.summary }, "原始 Attempt 上下文"),
          h("pre", { style: css.pre }, raw({ id: attempt.id, sessionId: attempt.sessionId, turn: attempt.turn, step: attempt.step, mode: attempt.mode, enabled: attempt.enabled, outcome: attempt.outcome, requestSeq: attempt.requestSeq }))
        )
      );
    }

    function valuesText(value, pick = (v) => v, fallback = "无") {
      const picker = typeof pick === "function" ? pick : (v) => v;
      const items = Array.isArray(value) ? value.map(picker).filter(present) : [];
      return items.length ? items.join("、") : fallback;
    }

    function PanelRow({ label, children }) {
      return h("div", { style: css.row },
        h("div", { style: css.key }, label),
        h("div", { style: css.value }, children)
      );
    }

    function Unavailable({ what }) {
      return h("div", { style: css.empty }, text(what, "该字段") + "：unavailable（运行时未记录；前端不推测补全）");
    }

    function TaskModelView({ reflex2, latestNeeds, onOpenNeed }) {
      const task = reflex2 && reflex2.taskModel ? reflex2.taskModel : null;
      if (!task) return h(Unavailable, { what: "Session Task Model" });
      const needs = Array.isArray(latestNeeds) ? latestNeeds : [];
      const transition = task.lastTransition || null;
      const boundaries = Array.isArray(task.boundaryHistory) ? task.boundaryHistory.slice(-6) : [];
      return h("div", { "data-reflex2-view": "task" },
        h("div", { style: css.section },
          h("div", { style: css.sectionTitle }, "当前任务模型"),
          h(PanelRow, { label: "Session" }, h("span", { style: css.mono }, text(task.sessionId))),
          h(PanelRow, { label: "主要任务" }, text(task.primaryGoal, "unavailable（尚未从用户消息建立目标）")),
          h(PanelRow, { label: "当前子任务" }, valuesText(task.subGoals, (g) => g && (g.text || g.title || g.goal || g.id), "无")),
          h(PanelRow, { label: "实体" }, valuesText(task.entities, null, "无")),
          h(PanelRow, { label: "约束" }, valuesText(task.constraints, null, "无")),
          h(PanelRow, { label: "当前步骤" }, text(task.currentStep, "unavailable")),
          h(PanelRow, { label: "未决问题" }, valuesText(task.openQuestions, (q) => q && (q.text || q.question || q), "无")),
          h(PanelRow, { label: "版本 / 代" }, "semanticVersion " + text(task.semanticVersion ?? task.version) + " · taskGeneration " + text(task.taskGeneration) + " · updatedAt " + fmtTime(task.updatedAt || task.lastTransitionAt)),
          transition ? h(PanelRow, { label: "最近变化" },
            h("div", null,
              h("div", null, text(transition.type) + " · " + (transition.material ? "实质变化" : "非实质变化") + " · " + fmtTime(transition.at)),
              h("div", { style: css.small }, text(transition.summary || transition.reason, "原因 unavailable"))
            )
          ) : h(Unavailable, { what: "Task Model 变化依据" })
        ),
        h("div", { style: css.section },
          h("div", { style: css.sectionTitle }, "Need 状态（来自运行时 explainability）"),
          needs.length ? needs.map((row) => h(PanelRow, { key: row.id, label: text(row.kind || row.gapType || "Need") },
            h("div", null,
              h("div", null, text(row.gapDescription || row.question, "unavailable"), " ", h(Badge, { tone: row.chain && row.chain.inRequest ? "done" : row.outcome === "runtime_off" || row.outcome === "pending" ? "not_run" : "empty" }, text(row.outcome, "unknown"))),
              h("div", { style: css.small },
                h("button", { type: "button", style: css.linkButton, onClick: () => onOpenNeed(row.id), title: "查看该 Need 的自然语言问题与触发依据" }, h("span", { style: css.mono }, text(row.id))),
                " · 关联任务 " + text(row.task) + " · 选中 " + listText(row.selectedFactIds, "无"))
            )
          )) : h(Unavailable, { what: "Predictive / Active / Recovery Need" })
        ),
        h("div", { style: css.section },
          h("div", { style: css.sectionTitle }, "任务边界记录"),
          boundaries.length ? h("ul", { style: css.list }, boundaries.map((row, i) => h("li", { key: i }, text(row.type || row.kind) + " · " + text(row.summary || row.reason) + " · taskGeneration " + text(row.taskGeneration) + " · " + fmtTime(row.at)))) : h(Unavailable, { what: "任务边界历史" })
        )
      );
    }

    function CandidatePoolView({ reflex2, latestNeeds = [], onOpenNeed }) {
      const rows = reflex2 && Array.isArray(reflex2.candidatePool) ? reflex2.candidatePool : null;
      const stats = reflex2 && reflex2.candidateStats ? reflex2.candidateStats : null;
      if (!rows) return h(Unavailable, { what: "RollingCandidatePool" });
      const needs = Array.isArray(latestNeeds) ? latestNeeds : [];
      const deliveredFactIds = new Set();
      for (const record of (reflex2 && reflex2.contextEpoch && reflex2.contextEpoch.delivered) || []) {
        for (const id of record.factIds || []) deliveredFactIds.add(String(id));
      }
      const idsOf = (row) => [row.localFactId, row.nativeId, row.factUid, row.candidateId].filter(present).map(String);
      const selectionFor = (row) => {
        const ids = idsOf(row);
        for (const need of needs) {
          const candidate = (need.candidates || []).find((item) => ids.includes(String(item.id)));
          const related = (need.relatedNeedIds || []).some((id) => ids.includes(String(id))) || (row.relatedNeedIds || []).includes(need.id);
          if (!candidate && !related) continue;
          const selectedFacts = (need.selectedFactIds || []).map(String);
          if ((candidate && (candidate.selected === true || selectedFacts.some((id) => ids.includes(id)))) || selectedFacts.some((id) => ids.includes(id))) {
            return { need, tone: "done", label: "已选中" };
          }
          if (candidate && candidate.passed === false) return { need, tone: "rejected", label: "未通过筛选" };
          if (candidate) return { need, tone: "empty", label: "已通过筛选，未选中" };
          return { need, tone: "not_run", label: "相关 Need，未保留选择记录" };
        }
        return null;
      };
      const toneOf = (status) => status === "selected" || status === "qualified" ? "done" : status === "rejected" ? "rejected" : status === "expired" || status === "superseded" ? "not_run" : "empty";
      return h("div", { "data-reflex2-view": "pool" },
        h("div", { style: css.section },
          h("div", { style: css.sectionTitle }, "候选池统计"),
          h(PanelRow, { label: "总数" }, text(stats && stats.size, String(rows.length)) + " · 字节 " + text(stats && stats.bytes) + " / " + text(stats && stats.maxBytes, "unavailable")),
          h(PanelRow, { label: "状态计数" }, stats && stats.counts ? Object.keys(stats.counts).map((k) => k + " " + stats.counts[k]).join(" · ") : "unavailable"),
          h(PanelRow, { label: "新增 / 合并" }, text(stats && stats.changes && stats.changes.added) + " / " + text(stats && stats.changes && stats.changes.merged)),
          h(PanelRow, { label: "重开 / 拒绝" }, text(stats && stats.changes && stats.changes.reopened) + " / " + text(stats && stats.changes && stats.changes.rejected)),
          h(PanelRow, { label: "淘汰 / 过期" }, text(stats && stats.changes && stats.changes.evicted) + " / " + text(stats && stats.changes && stats.changes.expired)),
          h(PanelRow, { label: "保护 / 可重开" }, text(stats && stats.protected) + " / " + text(stats && stats.reopenable)),
          h(PanelRow, { label: "容量 / 代" }, "soft " + text(stats && stats.softLimit) + " · hard " + text(stats && stats.hardLimit) + " · generation " + text(stats && stats.generation) + " · taskGeneration " + text(stats && stats.taskGeneration)),
          h(PanelRow, { label: "逐候选事件" }, (Array.isArray(reflex2.candidateEvents) ? reflex2.candidateEvents.length : 0) + " 条（最近 64）")
        ),
        h("div", { style: css.section },
          h("div", { style: css.sectionTitle }, "最近候选事件（进入 / 更新 / 过期 / 淘汰）"),
          Array.isArray(reflex2.candidateEvents) && reflex2.candidateEvents.length
            ? h("ul", { style: css.list }, reflex2.candidateEvents.slice(-12).reverse().map((row, i) => h("li", { key: i },
              text(row.action) + " · " + text(row.nativeId || row.localFactId || row.candidateId) + " · step " + text(row.step) + " · " + text(row.reason, "原因未记录") + " · 相关性 " + fmtScore(row.relevance))))
            : h(Unavailable, { what: "候选事件记录" })
        ),
        h("div", { style: css.section },
          h("div", { style: css.sectionTitle }, "候选明细"),
          rows.length ? rows.map((row) => {
            const selection = selectionFor(row);
            const delivered = idsOf(row).some((id) => deliveredFactIds.has(id));
            const evidence = row.factEvidence || null;
            return h("div", { key: row.candidateId, style: css.need, "data-reflex2-candidate": row.candidateId },
              h("div", { style: css.candHead },
                h("div", { style: css.needTitle }, text(row.statement, "unavailable（无正文）")),
                h(Badge, { tone: toneOf(row.status) }, "池内资格：" + text(row.status))
              ),
              h("div", { style: css.small }, h("span", { style: css.mono }, text(row.candidateId)), " · Fact " + text(row.nativeId || row.localFactId || row.factUid) + (present(row.revision) ? " · v" + text(row.revision) : "")),
              h(PanelRow, { label: "池内资格" }, h("span", null, h(Badge, { tone: toneOf(row.status) }, text(row.status)),
                row.status === "rejected" || row.rejectReason ? h("span", null, " · " + text(row.rejectReason), row.hardRejected ? " · 硬拒绝" : " · 软拒绝（可重评）") : null)),
              h(PanelRow, { label: "当前 Need 选择" }, selection
                ? h("span", null, h(Badge, { tone: selection.tone }, selection.label), " · ",
                  h("button", { type: "button", style: css.linkButton, onClick: () => onOpenNeed(selection.need.id), title: "查看该 Need 的自然语言问题与触发依据" }, h("span", { style: css.mono }, selection.need.id)))
                : h("span", { style: css.small }, "当前没有活动 Need 选择此候选")),
              h(PanelRow, { label: "上下文覆盖" }, row.inCurrentContext ? "已在当前上下文" : "不在当前上下文"),
              h(PanelRow, { label: "实际交付" }, delivered ? "已进入已确认的模型请求（按 ContextEpoch 交付记录）" : "未见已确认的实际交付"),
              h("div", { style: css.small }, "Topic: " + text(row.topicUri) + " · Fact 声明来源: " + text(row.sourceUri)),
              h("div", { style: css.small }, "证据: " + text(row.evidenceLevel || row.evidenceStatus) + " · 生命周期: " + text(row.lifecycle) + " · 相关性 " + fmtScore(row.relevance) + "（峰值 " + fmtScore(row.peakRelevance) + "）"),
              row.whyEntered && row.whyEntered.length ? h("div", { style: css.small }, "进入原因: " + row.whyEntered.join(" · ")) : h(Unavailable, { what: "进入候选池原因" }),
              h("div", { style: css.small }, "关联 Need: ",
                (row.relatedNeedIds || []).length ? row.relatedNeedIds.map((id, i) => h("span", { key: id }, i ? "、" : "", h("button", { type: "button", style: css.linkButton, onClick: () => onOpenNeed(id) }, h("span", { style: css.mono }, String(id))))) : "无",
                " · 子任务: " + listText(row.relatedSubGoalIds, "无")),
              row.historicalSources && row.historicalSources.length ? h("div", { style: css.small }, "历史关联来源（仅发现线索，非 Fact 原始证据）: " + row.historicalSources.map((s) => text(s.sessionId) + (s.topicUri ? " (" + text(s.topicUri) + ")" : "")).join("；")) : null,
              h("div", { style: css.small }, "Fact 原始证据: ",
                evidence && evidence.sourceUri ? text(evidence.sourceUri)
                  : evidence && evidence.originalSourceAvailable === false ? "未记录原始来源；Topic 关联仅是发现回退"
                    : "unavailable（运行时未保留）"),
              h("div", { style: css.small }, "条件: " + valuesText(row.conditions, null) + " · 例外: " + valuesText(row.exceptions, null))
            );
          }) : h(Unavailable, { what: "候选池条目" })
        )
      );
    }

    function ContextEpochView({ reflex2 }) {
      const epoch = reflex2 && reflex2.contextEpoch ? reflex2.contextEpoch : null;
      if (!epoch) return h(Unavailable, { what: "ContextEpoch" });
      const retention = epoch.retention || null;
      const delivered = Array.isArray(epoch.delivered) ? epoch.delivered : [];
      const reinjected = Array.isArray(epoch.reinjected) ? epoch.reinjected : [];
      return h("div", { "data-reflex2-view": "epoch" },
        h("div", { style: css.section },
          h("div", { style: css.sectionTitle }, "当前上下文代"),
          h(PanelRow, { label: "当前 Epoch" }, text(epoch.current)),
          h(PanelRow, { label: "上次压缩" }, fmtTime(epoch.lastCompactedAt)),
          h(PanelRow, { label: "本 Epoch 交付" }, delivered.length + " 条" + (epoch.deliveredFactCount != null ? " · 去重 Fact " + epoch.deliveredFactCount : "")),
          h(PanelRow, { label: "重新注入" }, reinjected.length + " 条"),
          delivered.length ? h("ul", { style: css.list }, delivered.map((row, i) => h("li", { key: i }, text(row.needId) + " → " + listText(row.factIds, "无") + (row.tokens != null ? " · " + row.tokens + " tokens" : "") + (row.compacted ? " · 已压缩" : "")))) : h(Unavailable, { what: "本 Epoch 实际交付知识" })
        ),
        h("div", { style: css.section },
          h("div", { style: css.sectionTitle }, "压缩保留判定"),
          retention ? h("div", null,
            h(PanelRow, { label: "压缩" }, text(retention.compactionId) + " · epoch " + text(retention.epoch) + " · shadowed " + listText(retention.shadowedSeqs, "无")),
            h(PanelRow, { label: "完整保留" }, (retention.retainedFull || []).length + " 条"),
            h(PanelRow, { label: "部分 / 条件" }, (retention.partial || []).length + " / " + (retention.conditionLost || []).length),
            h(PanelRow, { label: "证据丢失" }, (retention.evidenceLost || []).length + " 条"),
            h(PanelRow, { label: "丢失 / 未知" }, (retention.lost || []).length + " / " + (retention.unknown || []).length),
            h(PanelRow, { label: "需重注入" }, listText(retention.needsReinjection, "无")),
            retention.rows && retention.rows.length ? h("details", { style: css.details },
              h("summary", { style: css.summary }, "逐条保留记录（" + retention.rows.length + "）"),
              h("ul", { style: css.list }, retention.rows.map((row, i) => h("li", { key: i }, text(row.factId) + " · " + text(row.retention) + " · 条件保留 " + text(row.conditionsRetained) + " · 证据保留 " + text(row.evidenceRetained) + " · 任务相关 " + text(row.taskRelevant))))
            ) : null
          ) : h(Unavailable, { what: "压缩保留状态" })
        )
      );
    }

    const ORIGIN_LABEL = {
      execution_problem: "执行问题",
      knowledge_gap: "知识缺口",
      memory_opportunity: "记忆机会"
    };
    const STATUS_LABEL = {
      open: "当前有效",
      partially_satisfied: "部分满足",
      satisfied: "已满足",
      expired: "已过期",
      cancelled: "已取消"
    };

    function LifecycleView({ reflex2, onOpenNeed }) {
      const needs = reflex2 && reflex2.needs ? reflex2.needs : null;
      const observations = reflex2 && Array.isArray(reflex2.observations) ? reflex2.observations : [];
      const opportunities = reflex2 && Array.isArray(reflex2.opportunities) ? reflex2.opportunities : [];
      const recalls = reflex2 && Array.isArray(reflex2.activeRecall) ? reflex2.activeRecall : [];
      const joint = reflex2 && Array.isArray(reflex2.jointAssessments) ? reflex2.jointAssessments : [];
      if (!needs && !task && !observations.length && !opportunities.length && !recalls.length) return null;
      const current = needs && Array.isArray(needs.current) ? needs.current : [];
      const stale = needs && Array.isArray(needs.stale) ? needs.stale : [];
      const closed = needs && Array.isArray(needs.closed) ? needs.closed : [];
      const task = reflex2 && reflex2.task ? reflex2.task : null;
      const needBlock = (row) => h("div", { key: row.id, style: css.need, "data-reflex-lifecycle-need": row.id },
        h("div", { style: css.needHead },
          h("div", null,
            h("div", { style: css.needTitle }, text(row.question, "unavailable（运行时未记录问题）")),
            h("div", { style: css.small },
              h("span", { style: css.mono }, text(row.id)),
              " · ", ORIGIN_LABEL[row.origin] || text(row.origin, "来源未记录"),
              " · 任务 gen " + text(row.taskGeneration, "0"),
              row.ruleId ? " · 规则 " + text(row.ruleId) : "",
              Array.isArray(row.evidenceKinds) && row.evidenceKinds.length ? " · 证据 " + row.evidenceKinds.join("/") : "",
              row.askKind ? " · 判断类型 " + text(row.askKind) : "",
              row.decisionObject ? " · 决策对象 " + text(row.decisionObject) : ""
            )
          ),
          h(Badge, { tone: row.status === "satisfied" ? "done" : row.status === "expired" ? "not_run" : row.blocking ? "rejected" : "empty" },
            (STATUS_LABEL[row.status] || text(row.status)) + (row.blocking ? " · blocking" : ""))
        ),
        h("div", { style: css.small },
          "缺口 " + text(row.gap) + " · 属性 " + text(row.requiredAttribute, "未记录") + " · 创建 step " + text(row.createdAtStep),
          row.closedBy ? " · 关闭原因 " + text(row.closedBy) + " @ step " + text(row.closedAtStep) : ""
        ),
        row.memoryBasis ? h("div", { style: css.small }, "记忆依据: " + text(row.memoryBasis.kind) + (row.memoryBasis.blockingEvidence ? "（正向证据）" : "（非注入许可）")) : null,
        row.coverage ? h("div", { style: css.small }, "组合覆盖: " + row.coverage.subNeeds.map((sub) => (sub.role || "?") + "=" + ((sub.coveredFacts ?? []).length ? sub.coveredFacts.join("/") : text(sub.status))).join(" · ")) : null,
        Array.isArray(row.events) && row.events.length ? h("div", { style: css.small },
          "生命周期: " + row.events.map((event) => (event.status || "") + "@" + text(event.step) + (event.reason ? "(" + event.reason + ")" : "")).join(" → ")) : null,
        h("button", { type: "button", style: css.linkButton, onClick: () => onOpenNeed(row.id), title: "在 Need / 交付链中定位" }, "在交付链中定位")
      );
      return h("div", { "data-reflex2-view": "lifecycle" },
        task ? h("div", { style: css.section },
          h("div", { style: css.sectionTitle }, "当前任务 · " + text(task.status, "unknown") + " · taskGeneration " + text(task.generation, "0")),
          h("div", { style: css.need, "data-reflex-task": "current" },
            h("div", { style: css.needTitle }, text(task.primaryGoal, "unavailable（运行时未记录任务目标）")),
            h("div", { style: css.small }, "session " + text(task.sessionId) + " · task " + text(task.taskId)),
            task.currentStep ? h("div", { style: css.small }, "当前子任务: " + text(task.currentStep)) : null,
            Array.isArray(task.subGoals) && task.subGoals.length ? h("div", { style: css.small }, "子目标: " + task.subGoals.map((item) => text(item.text) + "[" + text(item.status) + "]").join(" · ")) : null,
            Array.isArray(task.pendingTasks) && task.pendingTasks.length ? h("div", { style: css.small }, "待执行: " + task.pendingTasks.join(" · ")) : null,
            task.completionClaim ? h("div", { style: css.small }, "完成报告（未单独视为验收）: " + text(task.completionClaim.summary)) : null,
            Array.isArray(task.history) && task.history.length ? h("details", { style: css.small },
              h("summary", null, "已完成 / 被替代任务（" + task.history.length + "）"),
              task.history.map((row, i) => h("div", { key: i, style: css.row },
                h("div", { style: css.key }, text(row.status) + " · gen " + text(row.taskGeneration)),
                h("div", { style: css.value }, text(row.goal), h("div", { style: css.small }, "结束原因 " + text(row.reason) + " · " + text(row.endedAt)))
              ))
            ) : null
          )
        ) : null,
        stale.length ? h("div", { style: css.section },
          h("div", { style: css.sectionTitle }, "旧任务未关闭 Need（" + stale.length + "，仍占用活动槽位）"),
          stale.map((row) => h("div", { key: row.id, style: css.need },
            h("div", { style: css.needTitle }, text(row.question)),
            h("div", { style: css.small }, "status " + text(row.status) + " · task gen " + text(row.taskGeneration) + " · 当前 gen " + text(task && task.generation, "0") + " · " + text(row.ruleId))
          ))
        ) : null,
        joint.length ? h("div", { style: css.section },
          h("div", { style: css.sectionTitle }, "L2 联合语义判断（L1 之后、硬门前）"),
          joint.slice(-6).reverse().map((row, i) => h("div", { key: row.caseId || i, style: css.row },
            h("div", { style: css.key }, "step " + text(row.step) + " · " + text(row.verdict?.action, "unknown") + " · confidence " + text(row.verdict?.confidence)),
            h("div", { style: css.value },
              h("div", { style: css.small }, "L1: " + text(row.l1?.decision) + " · abstain " + ((row.l1?.abstained ?? []).map((x) => x.reason).join(",") || "none")),
              h("div", { style: css.small }, row.verdict?.abstainReason ? "L2 理由: " + text(row.verdict.abstainReason) : "L2 选择: " + ((row.verdict?.selectedFactIds ?? []).join(",") || "none")),
              h("div", { style: css.small }, "硬门: " + (row.hardGate ? (row.hardGate.passed ? "通过" : "拒绝 " + (row.hardGate.dropped ?? []).join(",")) : "未执行/未记录")),
              row.verdict?.evidence?.length ? h("div", { style: css.small }, "证据: " + row.verdict.evidence.map((e) => e.fact_id + "「" + String(e.quote).slice(0, 80) + "」").join(" · ")) : null
            )
          ))
        ) : null,
        observations.length ? h("div", { style: css.section },
          h("div", { style: css.sectionTitle }, "执行观察（不是记忆需求）"),
          observations.slice(-8).reverse().map((row, i) => h("div", { key: row.id || i, style: css.row },
            h("div", { style: css.key }, "step " + text(row.step) + " · " + text(row.tool)),
            h("div", { style: css.value },
              h("div", null, h(Badge, { tone: row.resolvedAtStep != null ? "done" : row.needAdmitted ? "rejected" : "empty" },
                row.resolvedAtStep != null ? "已解决 @ step " + text(row.resolvedAtStep) : row.needAdmitted ? "已建立需求" : "当前无记忆依据")),
              h("div", { style: css.small }, text(row.panelNote || row.head, "unavailable")),
              h("div", { style: css.small }, "class " + text(row.failureClass) + " · basis " + text(row.basis) + " · chars " + text(row.chars))
            )
          ))
        ) : null,
        current.length ? h("div", { style: css.section },
          h("div", { style: css.sectionTitle }, "当前有效 Need（" + current.length + "）"),
          current.map(needBlock)
        ) : null,
        closed.length ? h("details", { style: css.section },
          h("summary", { style: css.sectionTitle }, "已关闭 Need 历史（" + closed.length + "，折叠）"),
          closed.slice(-24).reverse().map(needBlock)
        ) : null,
        opportunities.length ? h("div", { style: css.section },
          h("div", { style: css.sectionTitle }, "潜在记忆机会（提案，不是注入许可）"),
          opportunities.slice(-6).reverse().map((row, i) => h("div", { key: (row.factKey || i) + ":" + i, style: css.row },
            h("div", { style: css.key }, text(row.reason)),
            h("div", { style: css.value },
              h("div", null, text(row.statement, "unavailable")),
              h("div", { style: css.small }, "Fact " + text(row.nativeId || row.factId) + " · 相关性 " + fmtScore(row.lexical) + " · step " + text(row.step) + " · 生命周期 " + text(row.lifecycleStatus, "未记录")),
              h("div", { style: css.small }, row.decision === "admitted" ? "已进入正式评估 → " + text(row.admittedNeedId) : "保留为机会（未进入交付）")
            )
          ))
        ) : null,
        recalls.length ? h("div", { style: css.section },
          h("div", { style: css.sectionTitle }, "Agent 主动 Recall（memory_recall）"),
          recalls.slice(-6).reverse().map((row, i) => h("div", { key: i, style: css.row },
            h("div", { style: css.key }, "step " + text(row.step) + " · epoch " + text(row.epoch)),
            h("div", { style: css.value },
              h("div", null, text(row.statement, "unavailable")),
              h("div", { style: css.small }, "query: " + text(row.query) + " · Fact " + text(row.nativeId || row.factId)),
              h("div", { style: css.small },
                h(Badge, { tone: row.status === "delivered" ? "done" : "empty" }, row.status === "delivered" ? "已在实际请求中确认" : "待请求确认"),
                " · backend " + text(row.backendStatus, "未记录"),
                row.status === "delivered" ? " · 自动路径不重复注入" : " · 未确认前不据此抑制自动路径")
            )
          ))
        ) : null
      );
    }

    function RuntimeInjectionPill({ sessionId }) {
      const [status, setStatus] = React.useState(null);
      const [error, setError] = React.useState(null);
      const [busy, setBusy] = React.useState(false);
      const [open, setOpen] = React.useState(() => typeof window !== "undefined" && new URLSearchParams(window.location.search).has("open"));
      const [view, setView] = React.useState(() => { const v = typeof window !== "undefined" ? new URLSearchParams(window.location.search).get("view") : null; return ["needs", "task", "pool", "epoch"].includes(v) ? v : "needs"; });
      const [focusNeedId, setFocusNeedId] = React.useState(null);
      const rootRef = React.useRef(null);

      React.useEffect(() => {
        if (!sessionId) return undefined;
        let alive = true;
        let timer = null;
        const load = async () => {
          try {
            const next = await fetchJson(STATUS_PATH + "?sessionId=" + encodeURIComponent(sessionId));
            if (alive) { setStatus(next); setError(null); }
          } catch (err) {
            if (alive) setError(String(err && err.message ? err.message : err));
          }
          if (alive) timer = setTimeout(load, open ? 1000 : 2000);
        };
        load();
        return () => { alive = false; if (timer) clearTimeout(timer); };
      }, [sessionId, open]);

      React.useEffect(() => {
        if (!open) return undefined;
        const onPointer = (event) => {
          if (rootRef.current && !rootRef.current.contains(event.target)) setOpen(false);
        };
        const onKey = (event) => { if (event.key === "Escape") setOpen(false); };
        document.addEventListener("pointerdown", onPointer, true);
        document.addEventListener("keydown", onKey);
        return () => {
          document.removeEventListener("pointerdown", onPointer, true);
          document.removeEventListener("keydown", onKey);
        };
      }, [open]);

      React.useEffect(() => {
        if (!open || !focusNeedId || view !== "needs") return undefined;
        const timer = setTimeout(() => {
          const node = [...document.querySelectorAll("[data-reflex-need]")].find((item) => item.getAttribute("data-reflex-need") === focusNeedId);
          if (node) node.scrollIntoView({ block: "center" });
        }, 60);
        return () => clearTimeout(timer);
      }, [open, focusNeedId, view]);

      if (!sessionId) return null;
      const enabled = Boolean(status && status.enabled);
      const explain = status && status.explain ? status.explain : null;
      const attempts = explain && Array.isArray(explain.attempts) ? explain.attempts : [];
      const latest = explain && explain.latest ? explain.latest : null;
      const activeAttempt = attempts.find((a) => a.id === (latest && latest.id)) || attempts[0] || null;
      const latestWithNeeds = attempts.find((a) => Array.isArray(a.needs) && a.needs.length) || null;
      const latestNeeds = latestWithNeeds && Array.isArray(latestWithNeeds.needs) ? latestWithNeeds.needs : (activeAttempt && Array.isArray(activeAttempt.needs) ? activeAttempt.needs : []);
      const injected = latestNeeds.some((n) => n.chain.inRequest);
      const reflex2 = status && status.reflex2 ? status.reflex2 : null;
      const runtimeLifecycle = reflex2 && reflex2.runtimeLifecycle ? reflex2.runtimeLifecycle : null;
      const restored = Boolean(runtimeLifecycle && runtimeLifecycle.snapshotRestored);
      const archived = Boolean(runtimeLifecycle && runtimeLifecycle.live === false);
      const deliveredCount = reflex2 && reflex2.contextEpoch ? (reflex2.contextEpoch.delivered || []).length : 0;
      const hasHistorical = Boolean(reflex2 && ((reflex2.candidatePool || []).length || deliveredCount || latestNeeds.length));
      const openNeed = (needId) => { setView("needs"); setFocusNeedId(needId); setOpen(true); };
      const toggle = async () => {
        if (busy) return;
        setBusy(true);
        try {
          const next = await fetchJson(TOGGLE_PATH, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ sessionId, enabled: !enabled })
          });
          setStatus(next); setError(null); setOpen(true);
        } catch (err) {
          setError(String(err && err.message ? err.message : err));
        } finally {
          setBusy(false);
        }
      };

      const label = enabled ? "Reflex ON" : "Reflex OFF";
      const effective = status ? status.effective : "unknown";
      const mode = status ? status.configuredMode : "?";
      return h("div", { ref: rootRef, style: css.root, "data-reflex-runtime": enabled ? "on" : "off" },
        h("button", {
          type: "button", style: css.button, onClick: toggle, disabled: busy,
          title: "运行时记忆注入：" + label + "（点击切换）",
          "aria-pressed": enabled, "data-reflex-toggle": enabled ? "on" : "off"
        },
          h("span", { style: css.dot(enabled) }),
          h("span", null, busy ? "切换中…" : label)
        ),
        h("button", {
          type: "button", style: Object.assign({}, css.button, { padding: "0 6px" }),
          onClick: () => setOpen((v) => !v), title: "查看 Need 与 Candidate 决策链",
          "aria-expanded": open, "data-reflex-details": "toggle"
        }, "▾"),
        open ? h("div", { style: css.panel, role: "dialog", "aria-label": "运行时记忆注入决策链", "data-reflex-panel": "open" },
          h("div", { style: css.titleRow },
            h("div", null,
              h("div", { style: css.title }, "运行时记忆注入 · Need 与 Candidate"),
              h("div", { style: css.hint }, enabled ? "每个工具结果后检查并注入；下方为运行时原始记录" : "已暂停检索与注入；Need 簿记仍继续")
            ),
            h("div", { style: { textAlign: "right" } },
              h("div", { style: { color: "var(--dsw-alias-label-primary)", fontWeight: 600 } }, effective),
              h("div", { style: css.hint }, "mode: " + mode + (status && status.canInject ? " · canInject" : " · 不注入"))
            )
          ),
          error ? h("div", { style: Object.assign({}, css.warning, css.error) }, "状态接口错误：" + error + "（旧宿主可能未加载新路由；重启 DSH Web 宿主后重试）") : null,
          !status && !error ? h("div", { style: css.empty }, "正在读取运行时状态…") : null,
          status && !status.featureEnabled ? h("div", { style: css.warning }, "Runtime injection feature 在配置中关闭；开关无法启用。") : null,
          effective === "shadow_only" ? h("div", { style: css.warning }, "当前是 Shadow 模式：Need/Recall/Candidate/Filter/Selection 均会真实执行，但选择结果只记录为模拟，绝不写入模型请求。") : null,
          restored ? h("div", { style: css.warning }, "当前状态来自持久化快照恢复（" + fmtTime(runtimeLifecycle.restoredAt) + "）。候选、Epoch 和交付记录是恢复的历史快照，不代表本进程的新请求。") : archived ? h("div", { style: css.warning }, "当前状态来自已归档的隔离运行快照（" + text(runtimeLifecycle.source || "archived_run") + "）。这是历史记录，不代表本进程正在运行，也不把历史候选计为当前交付。") : null,
          !activeAttempt && !hasHistorical ? h("div", { style: css.empty }, "还没有运行时记录。发送一条消息并产生工具结果后，这里会出现 Need 与候选。") : null,
          !activeAttempt && hasHistorical ? h("div", { style: css.notice }, "当前没有活动 step 记录；下方候选与交付来自已恢复的历史快照。") : null,
          activeAttempt ? h("div", { style: css.notice },
            "最近记录：step " + text((latestWithNeeds || activeAttempt).step) + " · Need " + latestNeeds.length + " 个 · ",
            injected ? "已确认进入真实模型请求" : "尚未确认进入真实模型请求",
            " · 只有最后一步 Model Request 为“完成”才计为真实注入。"
          ) : null,
          status && status.reflex2 ? h("div", { style: css.tabs },
            [["needs", "Need / 交付链"], ["task", "Session Task Model"], ["pool", "RollingCandidatePool"], ["epoch", "Context Epoch"]].map(([key, label]) =>
              h("button", { key, type: "button", style: Object.assign({}, css.tab, view === key ? css.tabActive : {}), onClick: () => setView(key), "data-reflex-view": key }, label)
            )
          ) : null,
          status && status.reflex2 && view === "task" ? h(TaskModelView, { reflex2: status.reflex2, latestNeeds, onOpenNeed: openNeed }) : null,
          status && status.reflex2 && view === "pool" ? h(CandidatePoolView, { reflex2: status.reflex2, latestNeeds, onOpenNeed: openNeed }) : null,
          status && status.reflex2 && view === "epoch" ? h(ContextEpochView, { reflex2: status.reflex2 }) : null,
          view === "needs" && status && status.reflex2 ? h(LifecycleView, { reflex2: status.reflex2, onOpenNeed: openNeed }) : null,
          view === "needs" && attempts.length ? attempts.map((attempt, index) => h(AttemptCard, { key: attempt.id, attempt, index, focusNeedId })) : null,
          h("div", { style: Object.assign({}, css.hint, { marginTop: 8 }) },
            "数据来自运行时 explainability 记录；unavailable 表示运行时不记录该字段，前端不推测补全。Shadow 模拟永不计为真实注入。"
          )
        ) : null
      );
    }

    function apply(ctx) {
      ctx.slots.inject("conversation.composer.dock", () => ctx.slots.register({
        name: "conversation.composer.dock",
        id: "reflex-runtime-injection",
        order: 2,
        inject: (sessionId) => ({ sessionId })
      }, RuntimeInjectionPill));
    }

    return { apply, inject: ["slots"] };
  }
});
