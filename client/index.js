window.__ModuleLoader__.load({
  id: "dsh-memory-reflex",
  factory: (require) => {
    const React = require("react");
    const h = React.createElement;

    const STATUS_PATH = "/reflex/runtime/status";
    const TOGGLE_PATH = "/reflex/runtime/toggle";
    const STAGES = [
      ["1", "retrieval_triggered", "检索已触发"],
      ["2", "candidates_found", "找到候选"],
      ["3", "passed_filter", "通过筛选"],
      ["4", "injected_into_request", "写入真实请求"]
    ];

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
        width: "min(360px, calc(100vw - 24px))",
        background: "var(--dsw-specific-menu, var(--dsw-alias-bg-layer-1, #fff))",
        border: "0.5px solid var(--dsw-alias-border-l2)",
        borderRadius: "var(--dsw-radius-lg)",
        boxShadow: "var(--dsw-elevation-prominent, 0 8px 30px rgba(0,0,0,.16))",
        color: "var(--dsw-alias-label-secondary)",
        padding: "12px 14px", fontSize: "12px", lineHeight: "18px",
        textAlign: "left"
      },
      titleRow: { display: "flex", alignItems: "center", justifyContent: "space-between", gap: "12px", marginBottom: "8px" },
      title: { color: "var(--dsw-alias-label-primary)", fontWeight: 500, fontSize: "13px" },
      hint: { color: "var(--dsw-alias-label-tertiary)", fontSize: "11px" },
      grid: { display: "grid", gridTemplateColumns: "78px minmax(0, 1fr)", gap: "4px 10px", margin: 0 },
      dt: { color: "var(--dsw-alias-label-tertiary)", margin: 0 },
      dd: { margin: 0, minWidth: 0, overflowWrap: "anywhere", fontVariantNumeric: "tabular-nums" },
      stages: { display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: "4px", margin: "9px 0 2px" },
      stage: (on) => ({
        borderRadius: "4px", padding: "3px 2px", textAlign: "center", fontSize: "10px",
        color: on ? "var(--dsw-alias-label-primary)" : "var(--dsw-alias-label-tertiary)",
        background: on ? "color-mix(in srgb, var(--dsw-alias-accent, #2f9e44) 16%, transparent)" : "var(--dsw-alias-bg-module-platform, rgba(0,0,0,.04))",
        border: "0.5px solid " + (on ? "var(--dsw-alias-accent, #2f9e44)" : "transparent")
      }),
      rule: { borderTop: "0.5px solid var(--dsw-alias-border-l2)", margin: "9px 0" },
      error: { color: "var(--dsw-alias-label-error, #c92a2a)" }
    };

    function fmtTime(value) {
      if (!value) return "—";
      try { return new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit" }).format(new Date(value)); }
      catch { return String(value); }
    }
    function list(value) {
      const items = Array.isArray(value) ? value.filter(Boolean) : [];
      return items.length ? items.join(", ") : "—";
    }
    async function fetchJson(url, options) {
      const response = await fetch(url, Object.assign({ credentials: "same-origin" }, options));
      let body = null;
      try { body = await response.json(); } catch { body = null; }
      if (!response.ok) throw new Error((body && (body.error || body.message)) || ("HTTP " + response.status));
      return body;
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
      const latest = status && status.latest ? status.latest : null;
      const stage = latest ? latest.stage : 0;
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
      const requestId = status && status.requestSeq != null ? "request/header #" + status.requestSeq : "—";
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
          onClick: () => setOpen((v) => !v), title: "查看最近一次注入状态",
          "aria-expanded": open, "data-reflex-details": "toggle"
        }, "▾"),
        open ? h("div", { style: css.panel, role: "dialog", "aria-label": "运行时记忆注入状态" },
          h("div", { style: css.titleRow },
            h("div", null,
              h("div", { style: css.title }, "运行时记忆注入"),
              h("div", { style: css.hint }, enabled ? "每个工具结果后检查并注入" : "已暂停检索与注入")
            ),
            h("div", { style: { textAlign: "right" } },
              h("div", { style: { color: "var(--dsw-alias-label-primary)", fontWeight: 500 } }, effective),
              h("div", { style: css.hint }, "mode: " + (status ? status.configuredMode : "?"))
            )
          ),
          error ? h("div", { style: css.error }, "状态接口错误：" + error) : null,
          h("div", { style: css.stages }, STAGES.map(([num, key, name]) =>
            h("div", { key, style: css.stage(stage >= Number(num)), title: key }, num + " " + name)
          )),
          h("div", { style: css.rule }),
          h("dl", { style: css.grid },
            h("dt", { style: css.dt }, "最近触发"), h("dd", { style: css.dd }, fmtTime(latest && (latest.lastTriggerAt || latest.startedAt))),
            h("dt", { style: css.dt }, "Need"), h("dd", { style: css.dd }, list(latest && latest.needIds)),
            h("dt", { style: css.dt }, "检索到"), h("dd", { style: css.dd }, list(latest && latest.retrievedFactIds)),
            h("dt", { style: css.dt }, "通过筛选"), h("dd", { style: css.dd }, list(latest && latest.passedFactIds)),
            h("dt", { style: css.dt }, "实际注入"), h("dd", { style: css.dd }, list(latest && latest.injectedFactIds)),
            h("dt", { style: css.dt }, "未注入原因"), h("dd", { style: css.dd }, (latest && latest.abstainReason) || "—"),
            h("dt", { style: css.dt }, "模型请求"), h("dd", { style: css.dd }, requestId),
            h("dt", { style: css.dt }, "消息 ID"), h("dd", { style: css.dd }, (latest && latest.messageId) || "—")
          ),
          h("div", { style: Object.assign({}, css.hint, { marginTop: 8 }) },
            stage === 4 ? "已确认写入下一次真实模型请求。" : "只有第 4 步“写入真实请求”才算注入完成。"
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
