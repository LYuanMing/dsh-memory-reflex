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
      empty: { color: "var(--dsw-alias-label-tertiary)", fontSize: "11px", margin: "5px 0" }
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

    function NeedCard({ row, defaultOpen }) {
      const kindBits = [row.kind, row.layer, row.persistent ? "persistent" : null, row.blocking ? "blocking" : null].filter(Boolean);
      return h("details", { style: css.need, open: defaultOpen, "data-reflex-need": row.id },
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
          Field({ label: "知识缺口", children: h("span", null, "类型 ", text(row.gapType), "；", text(row.question, "问题 unavailable"), row.requiredAttribute ? "；需要属性 " + row.requiredAttribute : "") }),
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

    function AttemptCard({ attempt, index }) {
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
        needs.length ? needs.map((row, i) => h(NeedCard, { key: row.id, row, defaultOpen: index === 0 && i === 0 })) : h("div", { style: css.empty }, "本次 step 无 Need 记录。"),
        h("details", { style: css.details },
          h("summary", { style: css.summary }, "原始 Attempt 上下文"),
          h("pre", { style: css.pre }, raw({ id: attempt.id, sessionId: attempt.sessionId, turn: attempt.turn, step: attempt.step, mode: attempt.mode, enabled: attempt.enabled, outcome: attempt.outcome, requestSeq: attempt.requestSeq }))
        )
      );
    }

    function RuntimeInjectionPill({ sessionId }) {
      const [status, setStatus] = React.useState(null);
      const [error, setError] = React.useState(null);
      const [busy, setBusy] = React.useState(false);
      const [open, setOpen] = React.useState(false);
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

      if (!sessionId) return null;
      const enabled = Boolean(status && status.enabled);
      const explain = status && status.explain ? status.explain : null;
      const attempts = explain && Array.isArray(explain.attempts) ? explain.attempts : [];
      const latest = explain && explain.latest ? explain.latest : null;
      const activeAttempt = attempts.find((a) => a.id === (latest && latest.id)) || attempts[0] || null;
      const latestWithNeeds = attempts.find((a) => Array.isArray(a.needs) && a.needs.length) || null;
      const latestNeeds = latestWithNeeds && Array.isArray(latestWithNeeds.needs) ? latestWithNeeds.needs : (activeAttempt && Array.isArray(activeAttempt.needs) ? activeAttempt.needs : []);
      const injected = latestNeeds.some((n) => n.chain.inRequest);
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
          !activeAttempt ? h("div", { style: css.empty }, "还没有运行时记录。发送一条消息并产生工具结果后，这里会出现 Need 与候选。") : null,
          activeAttempt ? h("div", { style: css.notice },
            "最近记录：step " + text((latestWithNeeds || activeAttempt).step) + " · Need " + latestNeeds.length + " 个 · ",
            injected ? "已确认进入真实模型请求" : "尚未确认进入真实模型请求",
            " · 只有最后一步 Model Request 为“完成”才计为真实注入。"
          ) : null,
          attempts.length ? attempts.map((attempt, index) => h(AttemptCard, { key: attempt.id, attempt, index })) : null,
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
