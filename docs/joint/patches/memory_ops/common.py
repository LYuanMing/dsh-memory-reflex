# -*- coding: utf-8 -*-
"""Shared read-only parsing utilities for OpenViking memory observability.

No module in memory_ops may write outside its own state/report directories.
"""
from __future__ import annotations

import datetime as _dt
import hashlib
import json
import os
import re
import tempfile
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional, Sequence, Tuple

UTC = _dt.timezone.utc
FACT_RE = re.compile(r"^\s*[-*]\s+(F\d+[A-Za-z]?)(?![A-Za-z0-9])\s*(.*)$")
LABEL_RE = re.compile(r"\[([^\]]*)\]")
HEADING_RE = re.compile(r"^(#{1,6})\s+(.*)$")
RELATED_RE = re.compile(r"^Related\s*[:：]\s*(.+?)\s*$", re.IGNORECASE)
PROJECT_RE = re.compile(r"^Project\s*[:：]\s*(.+?)\s*$", re.IGNORECASE)
SCHEMA_RE = re.compile(r"^Schema-Version\s*[:：]\s*(.+?)\s*$", re.IGNORECASE)
MEMORY_FIELDS_RE = re.compile(r"<!--\s*MEMORY_FIELDS\s*(\{.*?\})\s*-->", re.S)
NUMBER_UNIT_RE = re.compile(
    r"(-?\d+(?:\.\d+)?)\s*(°C|℃|摄氏度|mV|µV|uV|kV|V|mA|µA|uA|A|GHz|MHz|kHz|Hz|ms|µs|us|ns|s|ppm|%|bit|bytes?|KB|MB|GB|dBm|dB)(?![A-Za-z0-9])"
)
# --- Phase 5.7.1: condition vocabulary -------------------------------------
# Every regex below feeds the semantic signature.  Values are normalized by
# normalize_condition_value() so that "25°C" / "25 ℃" / "25.0°C" agree.
TEMPERATURE_RE = re.compile(r"(-?\d+(?:\.\d+)?)\s*(?:°\s*C|℃|摄氏度)")
VOLTAGE_RE = re.compile(r"(-?\d+(?:\.\d+)?)\s*(mV|µV|uV|kV|V)(?![A-Za-z0-9])")
CURRENT_RE = re.compile(r"(-?\d+(?:\.\d+)?)\s*(mA|µA|uA|A)(?![A-Za-z0-9])")
FREQ_RE = re.compile(r"(-?\d+(?:\.\d+)?)\s*(GHz|MHz|kHz|Hz)(?![A-Za-z0-9])")
BOARD_RE = re.compile(r"(?:(?:板|board|DUT)\s*[A-Za-z](?![A-Za-z0-9]))", re.IGNORECASE)  # Phase 5.8.6: board codes are not limited to A/B (sanitized production labels used 板 U/板 V).
CHANNEL_RE = re.compile(r"(?:通道|channel|CH)\s*(\d+)", re.IGNORECASE)
VERSION_RE = re.compile(r"(?:版本|version|ver\.?|v)\s*(\d+(?:\.\d+)+)", re.IGNORECASE)
HARDWARE_VERSION_RE = re.compile(
    r"(?:硬件版本号?|板卡版本号?|PCB\s*(?:rev(?:ision)?|版本)|HW\s*(?:rev(?:ision)?|版本)|hardware\s*(?:rev(?:ision)?|version))"
    r"\s*(?:为|是|[:：])?\s*([A-Za-z]?\d+(?:\.\d+)*|[A-Za-z])(?![A-Za-z0-9])",
    re.IGNORECASE,
)
FIRMWARE_VERSION_RE = re.compile(
    r"(?:固件(?:版本|版本号)?|firmware|FW)\s*(?:版本|version|ver\.?)?\s*(?:为|是|[:：])?\s*([vV]?\d+(?:\.\d+)+)(?![A-Za-z0-9])",
    re.IGNORECASE,
)
SOFTWARE_VERSION_RE = re.compile(
    r"(?:软件(?:版本|版本号)?|software|SW)\s*(?:版本|version|ver\.?)?\s*(?:为|是|[:：])?\s*([vV]?\d+(?:\.\d+)+)(?![A-Za-z0-9])",
    re.IGNORECASE,
)
DATE_RE = re.compile(r"(\d{4}[-/年]\d{1,2}[-/月]\d{1,2}日?)")
CLOCK_RE = re.compile(r"(?<!\d)(\d{1,2}:\d{2}(?::\d{2})?)(?!\d)")
ROUND_RE = re.compile(r"(第\s*[一二三四五六七八九十百\d]+\s*(?:轮|次|批|阶段|天|周))")
MEASURE_TARGET_RE = re.compile(
    r"(?:测量对象|测量目标|被测对象|测试对象|待测对象)\s*(?:为|是|[:：])?\s*([^\s，,。；;、:：]{1,24})"
)
CONDITION_CONTEXT_RE = re.compile(r"(?:测试条件|实验条件|工况|环境条件|测量条件|条件[:：])", re.IGNORECASE)
CONDITION_UNKNOWN_RE = re.compile(
    r"(?:(?:测试|实验|测量)?(?:条件|工况|环境|版本|温度|电压|电流|频率|板号|通道)[^。；;，,\n]{0,8}"
    r"(?:未知|待定|未记录|未标注|不详|不明|不清|待补充|TBD|unknown|n/?a))"
    r"|(?:(?:未知|待定|未记录|未标注|不详|不明)的?(?:条件|工况|环境|版本|温度|电压|电流|频率))"
    r"|(?:(?:特定|某些|某|其他|特殊|指定)的?(?:条件|工况|环境))",
    re.IGNORECASE,
)
CONDITION_AMBIGUOUS_RE = re.compile(r"在[^0-9。；;，,\n]{1,12}?条件下")
DIMENSION_KEYWORD_RES = {
    "temperature": re.compile(r"温度"),
    "voltage": re.compile(r"电压"),
    "current": re.compile(r"电流"),
    "frequency": re.compile(r"频率"),
    "channel": re.compile(r"(?:通道|channel)", re.IGNORECASE),
    "firmware_version": re.compile(r"(?:固件|firmware|(?<![A-Za-z])FW(?![A-Za-z]))"),
    "hardware_version": re.compile(r"(?:硬件版本|板卡版本|PCB\s*rev|HW\s*rev)", re.IGNORECASE),
    "experiment_time": re.compile(r"(?:实验时间|测试时间|测量时间)"),
}
CONDITION_DIMENSIONS = (
    "temperature", "voltage", "current", "frequency",
    "board", "hardware_version", "channel", "firmware_version", "software_version",
    "version", "experiment_time", "experiment_stage", "measurement_target", "environment",
)
ENV_WORDS = (
    "常温", "低温", "高温", "室温", "上电", "复位", "空闲", "负载", "休眠", "唤醒",
    "冷启动", "热启动", "首次", "后续", "默认",
    "真空", "氮气", "氩气", "暗室", "屏蔽", "户外", "室内", "湿热",
)
STAGE_WORDS = ("冷启动", "热启动", "上电阶段", "稳态", "瞬态", "预热", "老化", "初测", "复测")
EVIDENCE_BASE_WORDS = (
    ("open_question", ("待解问题", "待解", "open question")),
    ("hypothesis", ("假设", "推测", "hypothesis")),
    ("decision", ("决策", "决定")),
    ("configuration", ("配置", "设置")),
    ("conclusion", ("结论", "推断")),
    ("observation", ("观察", "观测", "实测", "复测")),
)
EVIDENCE_VERIFY_WORDS = (
    ("verified", ("独立验证", "独立复测", "已核验", "实测确认", "已验证", "独立确认")),
    ("reported", ("用户报告", "用户提供", "用户陈述", "用户给出", "用户告知", "未独立核验", "转述")),
    ("unverified", ("未验证", "待验证", "待核验", "未核验")),
)
SCOPE_GLOBAL_RE = re.compile(r"(全局|所有|全部|整体|通用|统一)")
SCOPE_LOCAL_RE = re.compile(r"(局部|仅|只|部分|当前|本主题|该话题|特定|单个)")
SEMANTIC_VERSION = "p57-semantic-v1"
NEGATIVE_MARKERS = (
    "不返回", "不包含", "不支持", "不生效", "不可用", "不能", "无法", "没有",
    "不到", "尚未", "未通过", "未生效", "未实现", "未覆盖", "失败", "缺",
    "partial", "部分", "不是", "并非", "未能", "未能自动", "不可",
)
POSITIVE_MARKERS = (
    "返回", "包含", "支持", "生效", "可用", "能", "可以", "通过", "pass",
    "完成", "命中", "成立", "实现", "覆盖", "成功", "已",
)
STATUS_STRIP_RE = re.compile(
    r"(?:用户报告|用户提供|用户陈述|未独立核验|未验证|已验证|观察|结论|配置|决策|假设|待解问题|待解|历史|已取代|superseded)",
    re.IGNORECASE,
)
STOPWORDS = {
    "the", "and", "for", "with", "from", "this", "that", "are", "was", "were",
    "用户", "报告", "未独立核验", "结论", "观察", "配置", "决策", "假设",
    "以及", "并且", "因此", "但是", "如果", "一个", "进行", "使用", "通过",
    "可以", "已经", "目前", "当前", "相关", "问题", "内容", "信息", "文件",
}


def now_utc() -> _dt.datetime:
    return _dt.datetime.now(UTC)


def iso(dt: Optional[_dt.datetime]) -> Optional[str]:
    if dt is None:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=UTC)
    return dt.astimezone(UTC).isoformat().replace("+00:00", "Z")


def parse_iso(value: Optional[str]) -> Optional[_dt.datetime]:
    if not value:
        return None
    s = str(value).strip()
    if s.endswith("Z"):
        s = s[:-1] + "+00:00"
    try:
        dt = _dt.datetime.fromisoformat(s)
    except ValueError:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=UTC)
    return dt.astimezone(UTC)


def sha256_text(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def sha256_file(path: os.PathLike | str) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def read_json(path: os.PathLike | str) -> Any:
    with open(path, "r", encoding="utf-8") as f:
        return json.load(f)


def write_json_atomic(path: os.PathLike | str, data: Any, allowed_roots: Sequence[str]) -> str:
    p = Path(path).resolve()
    allowed = [Path(x).resolve() for x in allowed_roots]
    if not any(p == a or a in p.parents for a in allowed):
        raise PermissionError(f"refusing write outside allowed roots: {p}")
    p.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(prefix=p.name + ".", suffix=".tmp", dir=str(p.parent))
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as f:
            json.dump(data, f, ensure_ascii=False, indent=2, sort_keys=False)
            f.write("\n")
        os.replace(tmp, p)
    finally:
        if os.path.exists(tmp):
            os.unlink(tmp)
    return str(p)


def write_text_atomic(path: os.PathLike | str, text: str, allowed_roots: Sequence[str]) -> str:
    p = Path(path).resolve()
    allowed = [Path(x).resolve() for x in allowed_roots]
    if not any(p == a or a in p.parents for a in allowed):
        raise PermissionError(f"refusing write outside allowed roots: {p}")
    p.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(prefix=p.name + ".", suffix=".tmp", dir=str(p.parent))
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as f:
            f.write(text)
        os.replace(tmp, p)
    finally:
        if os.path.exists(tmp):
            os.unlink(tmp)
    return str(p)


def normalize_space(text: str) -> str:
    return re.sub(r"\s+", " ", text or "").strip()


def strip_markdown(text: str) -> str:
    s = re.sub(r"\x60([^\x60]*)\x60", r"\1", text or "")
    s = re.sub(r"\*\*([^*]*)\*\*", r"\1", s)
    s = re.sub(r"\[([^\]]*)\]\([^)]*\)", r"\1", s)
    return s


def cjk_bigrams(text: str) -> List[str]:
    chars = re.findall(r"[\u4e00-\u9fff]", text or "")
    return [chars[i] + chars[i + 1] for i in range(len(chars) - 1)]


def tokenize(text: str) -> List[str]:
    s = strip_markdown(text or "").lower()
    s = STATUS_STRIP_RE.sub(" ", s)
    s = re.sub(r"https?://\S+", " ", s)
    s = re.sub(r"[A-Za-z]:\\[^\s]+", " ", s)
    s = re.sub(r"viking://\S+", " ", s)
    ascii_words = re.findall(r"[a-z0-9_][a-z0-9_.-]*", s)
    tokens = [w for w in ascii_words if len(w) > 1 and w not in STOPWORDS]
    tokens.extend(b for b in cjk_bigrams(s) if b not in STOPWORDS)
    seen = set()
    out = []
    for t in tokens:
        if t not in seen:
            seen.add(t)
            out.append(t)
    return out


def jaccard(a: Iterable[str], b: Iterable[str]) -> float:
    sa, sb = set(a), set(b)
    if not sa or not sb:
        return 0.0
    return len(sa & sb) / len(sa | sb)


def number_units(text: str) -> List[Tuple[str, str]]:
    out = []
    for m in NUMBER_UNIT_RE.finditer(text or ""):
        out.append((m.group(1), m.group(2)))
    return out


def norm_number_text(value: Any) -> str:
    """Canonical decimal text so "25", "25.0" and "-20" compare stably."""
    s = normalize_space(str(value if value is not None else ""))
    s = s.replace("−", "-").replace("–", "-").replace("＋", "+")
    try:
        f = float(s)
    except Exception:
        return s
    if f == int(f):
        return str(int(f))
    return ("%g" % f)


def normalize_unit(unit: Any) -> str:
    u = normalize_space(str(unit or ""))
    u = u.replace("μ", "u").replace("µ", "u")
    u = u.replace("℃", "°C").replace("摄氏度", "°C").replace("° C", "°C")
    u = u.replace(" ", "")
    return u.lower()


def normalize_condition_value(dimension: str, value: Any) -> str:
    v = normalize_space(str(value if value is not None else ""))
    if not v:
        return ""
    if dimension in ("temperature", "voltage", "current", "frequency", "channel"):
        return norm_number_text(v)
    if dimension in ("hardware_version", "firmware_version", "software_version", "version"):
        return v.lstrip("vV").strip(".")
    if dimension == "board":
        return v.lower().replace(" ", "")
    if dimension == "experiment_time":
        return v.replace("年", "-").replace("月", "-").replace("日", "").replace("/", "-")
    return v


def _scan_conditions(text: str) -> Dict[str, List[str]]:
    """Deterministic condition scan of one text blob (no provenance)."""
    s = text or ""
    found: Dict[str, set] = {}

    def add(dimension: str, value: Any) -> None:
        nv = normalize_condition_value(dimension, value)
        if nv:
            found.setdefault(dimension, set()).add(nv)

    for m in TEMPERATURE_RE.finditer(s):
        add("temperature", m.group(1))
    for m in VOLTAGE_RE.finditer(s):
        add("voltage", m.group(1))
    for m in CURRENT_RE.finditer(s):
        add("current", m.group(1))
    for m in FREQ_RE.finditer(s):
        add("frequency", m.group(1))
    for m in BOARD_RE.finditer(s):
        add("board", m.group(0))
    for m in CHANNEL_RE.finditer(s):
        add("channel", m.group(1))
    for m in HARDWARE_VERSION_RE.finditer(s):
        add("hardware_version", m.group(1))
    for m in FIRMWARE_VERSION_RE.finditer(s):
        add("firmware_version", m.group(1))
    for m in SOFTWARE_VERSION_RE.finditer(s):
        add("software_version", m.group(1))
    for m in VERSION_RE.finditer(s):
        add("version", m.group(1))
    for m in DATE_RE.finditer(s):
        add("experiment_time", m.group(1))
    for m in CLOCK_RE.finditer(s):
        add("experiment_time", m.group(1))
    for m in ROUND_RE.finditer(s):
        add("experiment_stage", m.group(1))
    for w in STAGE_WORDS:
        if w in s:
            add("experiment_stage", w)
    for m in MEASURE_TARGET_RE.finditer(s):
        add("measurement_target", m.group(1))
    for w in ENV_WORDS:
        if w in s:
            add("environment", w)
    return {k: sorted(v) for k, v in found.items()}


def conditions(text: str) -> Dict[str, Any]:
    """Conditions found in one text blob.  Kept backwards compatible: the old
    API accepted a text and returned a {dimension: [values]} mapping."""
    return _scan_conditions(text)


def merge_condition_maps(*maps: Any) -> Dict[str, List[str]]:
    out: Dict[str, set] = {}
    for m in maps:
        if not m or not isinstance(m, dict):
            continue
        for dim, vals in m.items():
            if isinstance(vals, (str, int, float)):
                vals = [vals]
            for v in vals or []:
                nv = normalize_condition_value(dim, v)
                if nv:
                    out.setdefault(dim, set()).add(nv)
    return {k: sorted(v) for k, v in out.items()}


def condition_unknowns(text: str = "", label: str = "", section: str = "",
                       conditions_map: Optional[Dict[str, Any]] = None) -> Tuple[List[str], List[str]]:
    """Detect unrecognised/ambiguous condition context.

    Returns (unknown_dimensions, issues).  Deliberately conservative: whenever
    a condition dimension is mentioned without a parseable value, or a clause
    says conditions are unknown/unspecified, callers must treat the fact as
    condition-conflicting-unknown instead of guessing a value.
    """
    conds = conditions_map or {}
    unknown_dims: List[str] = []
    issues: List[str] = []
    for source, blob in (("text", text), ("label", label), ("section", section)):
        if not blob:
            continue
        for m in CONDITION_UNKNOWN_RE.finditer(blob):
            issues.append(source + ":" + normalize_space(m.group(0))[:48])
        for dim, kw in DIMENSION_KEYWORD_RES.items():
            if conds.get(dim):
                continue
            if kw.search(blob):
                unknown_dims.append(dim)
        if not conds:
            if CONDITION_CONTEXT_RE.search(blob):
                issues.append(source + ":condition_context_without_values")
            m = CONDITION_AMBIGUOUS_RE.search(blob)
            if m:
                issues.append(source + ":ambiguous_clause:" + normalize_space(m.group(0))[:32])
    return sorted(set(unknown_dims)), sorted(set(issues))


def extract_conditions(text: str = "", label: str = "", section: str = "",
                       context: Optional[Dict[str, Any]] = None,
                       context_issues: Optional[List[str]] = None) -> Dict[str, Any]:
    """Extract conditions from fact text + evidence label + section heading +
    recognised experiment context, with provenance and unknown markers."""
    merged: Dict[str, set] = {}
    sources: Dict[str, set] = {}
    for source, blob in (("text", text), ("label", label), ("section", section)):
        found = _scan_conditions(blob)
        for dim, vals in found.items():
            merged.setdefault(dim, set()).update(vals)
            sources.setdefault(dim, set()).add(source)
    if context:
        for dim, vals in context.items():
            if isinstance(vals, (str, int, float)):
                vals = [vals]
            for v in vals or []:
                nv = normalize_condition_value(dim, v)
                if nv:
                    merged.setdefault(dim, set()).add(nv)
                    sources.setdefault(dim, set()).add("context")
    conditions_map = {k: sorted(v) for k, v in merged.items() if v}
    condition_sources = {k: sorted(v) for k, v in sources.items() if v}
    unknown_dims, issues = condition_unknowns(text, label, section, conditions_map)
    for issue in context_issues or []:
        if issue not in issues:
            issues.append(issue)
    if issues or unknown_dims:
        status = "unknown"
    elif conditions_map:
        status = "explicit"
    else:
        status = "none"
    return {
        "conditions": conditions_map,
        "condition_sources": condition_sources,
        "condition_status": status,
        "condition_unknown": status == "unknown",
        "unknown_conditions": unknown_dims,
        "condition_issues": issues,
    }


def condition_signature(conditions_map: Any) -> Tuple[str, ...]:
    """Stable, sorted signature of a condition mapping (or of a raw text)."""
    if isinstance(conditions_map, str):
        conditions_map = _scan_conditions(conditions_map)
    parts = []
    for key in sorted(conditions_map or {}):
        vals = conditions_map[key]
        if isinstance(vals, (set, list, tuple)):
            vals = sorted({str(x) for x in vals})
            parts.append(key + "=" + "|".join(vals))
        else:
            parts.append(key + "=" + str(vals))
    return tuple(parts)


def evidence_level(text: str = "", label: str = "") -> Dict[str, str]:
    """Deterministic evidence level: base claim type + verification status."""
    blob = normalize_space((label or "") + " " + (text or ""))
    base = "unspecified"
    for name, words in EVIDENCE_BASE_WORDS:
        if any(w.lower() in blob.lower() for w in words):
            base = name
            break
    verification = "unspecified"
    for name, words in EVIDENCE_VERIFY_WORDS:
        if any(w in blob for w in words):
            verification = name
            break
    return {"base": base, "verification": verification,
            "evidence_level": base + ":" + verification}


def claim_scope(text: str = "") -> str:
    s = text or ""
    has_global = bool(SCOPE_GLOBAL_RE.search(s))
    has_local = bool(SCOPE_LOCAL_RE.search(s))
    if has_global and has_local:
        return "mixed"
    if has_global:
        return "global"
    if has_local:
        return "local"
    return "unspecified"


def normalized_numbers(fact: Dict[str, Any]) -> List[Tuple[str, str]]:
    out = []
    for item in fact.get("numbers") or []:
        try:
            value, unit = item[0], item[1]
        except Exception:
            continue
        out.append((norm_number_text(value), normalize_unit(unit)))
    return sorted(out)


_CONDITION_MASK_RES = (
    TEMPERATURE_RE, VOLTAGE_RE, CURRENT_RE, FREQ_RE, CHANNEL_RE, BOARD_RE,
    HARDWARE_VERSION_RE, FIRMWARE_VERSION_RE, SOFTWARE_VERSION_RE, VERSION_RE,
)
_SUBJECT_SPLIT_RE = re.compile(
    r"^(.{1,30}?)(?:为|是|等于|达到|约为|均为|确定为|降至|升至|保持在|不超过|不低于|高于|低于)"
)


def mask_condition_tokens(text: str) -> str:
    """Replace condition literals with a placeholder so that two facts that
    differ ONLY in condition values share the same proposition/predicate."""
    s = text or ""
    spans: List[Tuple[int, int]] = []
    for rx in _CONDITION_MASK_RES:
        for m in rx.finditer(s):
            spans.append((m.start(), m.end()))
    if not spans:
        return normalize_space(s)
    spans.sort()
    merged: List[Tuple[int, int]] = []
    for start, end in spans:
        if merged and start <= merged[-1][1]:
            merged[-1] = (merged[-1][0], max(merged[-1][1], end))
        else:
            merged.append((start, end))
    out: List[str] = []
    pos = 0
    for start, end in merged:
        out.append(s[pos:start])
        out.append(" <COND> ")
        pos = end
    out.append(s[pos:])
    return normalize_space("".join(out))


def split_subject_predicate(masked_core: str) -> Tuple[str, str]:
    s = normalize_space(masked_core or "")
    if not s:
        return "", ""
    m = _SUBJECT_SPLIT_RE.match(s)
    if not m:
        return "", s
    return normalize_space(m.group(1)), normalize_space(s[m.end(1):])


def semantic_signature(core: str, conditions_map: Dict[str, Any], condition_status: str,
                       evidence_level_value: str, polarity_value: int, scope: str,
                       unknown: Optional[List[str]] = None) -> Dict[str, Any]:
    """Build the deterministic semantic signature + semantic_sha256.

    Fields: subject / predicate / value / unit / conditions / evidence_level /
    polarity / scope (+ condition_status and explicit unknown markers).  The
    digest never contains condition *sources* (provenance is not semantics).
    """
    masked = mask_condition_tokens(core or "")
    subject, predicate = split_subject_predicate(masked)
    pairs = number_units(core or "")
    values = sorted({norm_number_text(v) for v, _ in pairs})
    units = sorted({normalize_unit(u) for _, u in pairs})
    payload = {
        "v": SEMANTIC_VERSION,
        "subject": subject or "unknown",
        "predicate": predicate,
        "value": values,
        "unit": units,
        "conditions": {k: sorted(str(x) for x in v) for k, v in sorted((conditions_map or {}).items())},
        "condition_status": condition_status or "none",
        "evidence_level": evidence_level_value or "unspecified:unspecified",
        "polarity": int(polarity_value),
        "scope": scope or "unspecified",
    }
    digest = sha256_text(json.dumps(payload, ensure_ascii=False, sort_keys=True, separators=(",", ":")))
    unknown_markers = list(unknown or [])
    if not subject and "subject" not in unknown_markers:
        unknown_markers.append("subject")
    return {
        "version": SEMANTIC_VERSION,
        "payload": payload,
        "unknown": unknown_markers,
        "semantic_sha256": digest,
    }


def _fact_evidence_level(fact: Dict[str, Any]) -> str:
    value = fact.get("evidence_level")
    if value:
        return str(value)
    label = str(fact.get("label") or "")
    text = str(fact.get("core") or fact.get("raw") or "")
    return evidence_level(text, label)["evidence_level"]


def _signature_payload(fact: Dict[str, Any]) -> Dict[str, Any]:
    sig = fact.get("semantic_signature") or {}
    return sig.get("payload") or {}


def _explicit_hypothesis(text: str) -> bool:
    """Phase 5.8.6: narrow hypothesis marker used by the merge gate.

    The public is_hypothesis() helper also accepts the weak word for
    "possible"; the merge gate must only treat explicit provisional-claim
    markers as incompatible with automatic dedup.
    """
    return bool(re.search(r"假设|推测|待验证|未验证|尚不确定|hypothesis", text or "", re.IGNORECASE))


def semantic_pair_gate(a: Dict[str, Any], b: Dict[str, Any]) -> Dict[str, Any]:
    """Compare two facts on the semantic signature fields that must never be
    relaxed for automatic merge/supersede: conditions, evidence level,
    polarity and numeric value/unit."""
    pay_a, pay_b = _signature_payload(a), _signature_payload(b)
    cond_a = merge_condition_maps(pay_a.get("conditions") if pay_a else a.get("conditions"))
    cond_b = merge_condition_maps(pay_b.get("conditions") if pay_b else b.get("conditions"))
    status_a = str(pay_a.get("condition_status") or a.get("condition_status") or "")
    status_b = str(pay_b.get("condition_status") or b.get("condition_status") or "")
    unknown_a = bool(a.get("condition_unknown")) or status_a == "unknown"
    unknown_b = bool(b.get("condition_unknown")) or status_b == "unknown"
    ev_a, ev_b = _fact_evidence_level(a), _fact_evidence_level(b)
    pol_a = int(a.get("polarity") if a.get("polarity") is not None else pay_a.get("polarity") or 0)
    pol_b = int(b.get("polarity") if b.get("polarity") is not None else pay_b.get("polarity") or 0)
    num_a, num_b = normalized_numbers(a), normalized_numbers(b)
    sha_a = str(a.get("semantic_sha256") or (a.get("semantic_signature") or {}).get("semantic_sha256") or "")
    sha_b = str(b.get("semantic_sha256") or (b.get("semantic_signature") or {}).get("semantic_sha256") or "")
    # Phase 5.8.6: hypothesis/speculation facts must never be auto-merged.
    # Even two byte-identical hypotheses are provisional claims, not settled
    # facts, so their duplicate status is not safe to collapse automatically.
    hyp_a = bool(a.get("hypothesis")) or _explicit_hypothesis(str(a.get("core") or a.get("raw") or ""))
    hyp_b = bool(b.get("hypothesis")) or _explicit_hypothesis(str(b.get("core") or b.get("raw") or ""))
    reasons: List[str] = []
    if unknown_a or unknown_b:
        reasons.append("condition_unknown")
    if hyp_a or hyp_b:
        reasons.append("hypothesis")
    if cond_a != cond_b:
        reasons.append("conditions_differ")
    if ev_a != ev_b:
        reasons.append("evidence_level_differs")
    if pol_a != pol_b:
        reasons.append("polarity_differs")
    if num_a != num_b:
        reasons.append("numbers_differ")
    conditions_compatible = (not unknown_a) and (not unknown_b) and cond_a == cond_b
    evidence_compatible = ev_a == ev_b
    polarity_compatible = pol_a == pol_b
    numbers_compatible = num_a == num_b
    return {
        "semantic_equal": bool(sha_a) and sha_a == sha_b,
        "condition_unknown": unknown_a or unknown_b,
        "conditions_equal": cond_a == cond_b,
        "conditions_compatible": conditions_compatible,
        "conditions": [cond_a, cond_b],
        "condition_status": [status_a, status_b],
        "evidence_level": [ev_a, ev_b],
        "evidence_compatible": evidence_compatible,
        "polarity": [pol_a, pol_b],
        "polarity_compatible": polarity_compatible,
        "numbers_equal": numbers_compatible,
        "numbers_compatible": numbers_compatible,
        "numbers": [num_a, num_b],
        "hypothesis": [hyp_a, hyp_b],
        "auto_merge_compatible": (conditions_compatible and evidence_compatible and polarity_compatible
                                   and not (hyp_a or hyp_b)),
        "duplicate_compatible": (conditions_compatible and evidence_compatible and polarity_compatible
                                 and numbers_compatible and not (hyp_a or hyp_b)),
        "reasons": reasons,
    }


def polarity(text: str) -> int:
    s = STATUS_STRIP_RE.sub(" ", strip_markdown(text or "")).lower()
    s = re.sub(r"来源不可用|来源：不可用|无来源", " ", s)
    neg = sum(1 for w in NEGATIVE_MARKERS if w in s)
    pos = sum(1 for w in POSITIVE_MARKERS if w in s)
    if neg and not pos:
        return -1
    if pos and not neg:
        return 1
    if neg and pos:
        if any(w in s for w in ("未通过", "不返回", "不包含", "不支持", "不生效", "不可用", "不能", "无法", "失败", "未实现", "未覆盖")):
            return -1
        if "不" in s and pos >= 1:
            return -1
        return 0
    return 0


def is_superseded(text: str, section: str = "") -> bool:
    s = (text or "") + " " + (section or "")
    return bool(re.search(r"已取代|被取代|已废弃|已失效|旧值|历史值|已纠正|已推翻|superseded|obsolete|deprecated", s, re.IGNORECASE))


def is_hypothesis(text: str) -> bool:
    return bool(re.search(r"假设|推测|未验证|待验证|可能|尚不确定|hypothesis", text or "", re.IGNORECASE))


def is_reported(text: str) -> bool:
    return bool(re.search(r"用户报告|用户提供|用户陈述|未独立核验|用户给出的|用户告知", text or ""))


def fact_core(text: str) -> str:
    s = strip_markdown(text or "")
    s = LABEL_RE.sub(" ", s)
    s = re.sub(r"^\s*F\d+[A-Za-z]?\s+", " ", s)
    s = normalize_space(s)
    return s


def _condition_context_from_line(line: str) -> Tuple[Dict[str, List[str]], List[str]]:
    """Conditions carried by a non-fact line (recognised experiment context).

    Only lines that explicitly talk about conditions/environment, or that name
    a recognised condition dimension, are treated as context, so ordinary
    prose and front-matter metadata do not leak into every fact of a section.
    """
    if not line or FACT_RE.match(line):
        return {}, []
    s = normalize_space(line)
    if not s:
        return {}, []
    has_context = bool(CONDITION_CONTEXT_RE.search(s))
    has_dim = any(rx.search(s) for rx in DIMENSION_KEYWORD_RES.values())
    conds = _scan_conditions(s)
    issues: List[str] = []
    unknown = CONDITION_UNKNOWN_RE.search(s)
    if unknown:
        issues.append("context:" + normalize_space(unknown.group(0))[:48])
    ambiguous = CONDITION_AMBIGUOUS_RE.search(s)
    if ambiguous:
        issues.append("context:ambiguous_clause:" + normalize_space(ambiguous.group(0))[:32])
    if not (has_context or has_dim or conds or issues):
        return {}, []
    if not conds and not issues:
        issues.append("context:condition_context_without_values")
    return conds, issues


def _merge_condition_dict(target: Dict[str, set], found: Optional[Dict[str, Any]]) -> None:
    for dim, vals in (found or {}).items():
        if isinstance(vals, (str, int, float)):
            vals = [vals]
        for v in vals or []:
            nv = normalize_condition_value(dim, v)
            if nv:
                target.setdefault(dim, set()).add(nv)


def parse_facts(text: str,
                context_conditions: Optional[Dict[str, Any]] = None) -> List[Dict[str, Any]]:
    """Parse fact lines and attach the Phase 5.7.1 semantic signature.

    Conditions are collected from four sources: the fact body, the evidence
    label (e.g. [观察；25°C]), the section heading, and recognisable
    experiment-context lines or MEMORY_FIELDS.conditions metadata.  The
    provenance of each condition is kept in condition_sources; when a
    condition is mentioned but cannot be resolved to a value the fact is
    marked condition_status="unknown" and is excluded from automatic
    exact-merge eligibility.
    """
    facts: List[Dict[str, Any]] = []
    section = ""
    section_context: Dict[str, set] = {}
    section_issues: List[str] = []
    doc_context: Dict[str, set] = {}
    doc_issues: List[str] = []
    seen_heading = False
    explicit_context = merge_condition_maps(context_conditions or {})
    for line_no, line in enumerate((text or "").splitlines(), start=1):
        hm = HEADING_RE.match(line)
        if hm:
            section = hm.group(2).strip()
            section_context = {}
            section_issues = []
            seen_heading = True
            continue
        m = FACT_RE.match(line)
        if not m:
            conds, issues = _condition_context_from_line(line)
            if conds or issues:
                if seen_heading:
                    _merge_condition_dict(section_context, conds)
                    section_issues.extend(issues)
                else:
                    _merge_condition_dict(doc_context, conds)
                    doc_issues.extend(issues)
            continue
        fid, rest = m.group(1), m.group(2)
        labels = LABEL_RE.findall(rest)
        label_text = "；".join(labels)
        core = fact_core(rest)
        context_map = merge_condition_maps(doc_context, section_context, explicit_context)
        context_issues = list(doc_issues) + list(section_issues)
        extracted = extract_conditions(text=core, label=label_text, section=section,
                                       context=context_map, context_issues=context_issues)
        ev = evidence_level(core, label_text)
        pol = polarity(core)
        scope = claim_scope(core)
        unknown_markers = list(extracted["unknown_conditions"])
        if extracted["condition_unknown"]:
            unknown_markers.append("conditions")
        if not core:
            unknown_markers.append("core")
        signature = semantic_signature(core, extracted["conditions"],
                                       extracted["condition_status"],
                                       ev["evidence_level"], pol, scope,
                                       unknown=unknown_markers)
        facts.append({
            "fact_id": fid,
            "line": line_no,
            "section": section,
            "raw": line.strip(),
            "text": normalize_space(rest),
            "label": label_text,
            "core": core,
            "tokens": tokenize(core),
            "polarity": pol,
            "conditions": extracted["conditions"],
            "condition_sources": extracted["condition_sources"],
            "condition_status": extracted["condition_status"],
            "condition_unknown": extracted["condition_unknown"],
            "unknown_conditions": extracted["unknown_conditions"],
            "condition_issues": extracted["condition_issues"],
            "condition_signature": condition_signature(extracted["conditions"]),
            "numbers": number_units(core),
            "semantic_signature": signature,
            "semantic_sha256": signature["semantic_sha256"],
            "evidence_level": ev["evidence_level"],
            "evidence_base": ev["base"],
            "evidence_verification": ev["verification"],
            "scope": scope,
            "auto_merge_eligible": extracted["condition_status"] != "unknown",
            "superseded": is_superseded(rest, section),
            "hypothesis": is_hypothesis(rest),
            "reported": is_reported(rest),
        })
    return facts


def parse_related_line(value: str) -> List[str]:
    parts = re.split(r"[,，;；]\s*", value or "")
    return [p.strip() for p in parts if p.strip()]


def parse_topic_doc(path: os.PathLike | str, memories_root: os.PathLike | str, user_space: str = "admin") -> Dict[str, Any]:
    p = Path(path)
    text = p.read_text(encoding="utf-8")
    rel = p.resolve().relative_to(Path(memories_root).resolve())
    rel_posix = rel.as_posix()
    uri = f"viking://user/{user_space}/memories/{rel_posix}"
    lines = text.splitlines()
    h1 = ""
    schema_version = None
    project = None
    related: List[str] = []
    for line in lines:
        if not h1:
            hm = HEADING_RE.match(line)
            if hm and len(hm.group(1)) == 1:
                h1 = hm.group(2).strip()
        sm = SCHEMA_RE.match(line)
        if sm:
            schema_version = sm.group(1).strip()
        pm = PROJECT_RE.match(line)
        if pm:
            project = pm.group(1).strip()
        rm = RELATED_RE.match(line)
        if rm:
            related.extend(parse_related_line(rm.group(1)))
    fields: Dict[str, Any] = {}
    fm = MEMORY_FIELDS_RE.search(text)
    if fm:
        try:
            fields = json.loads(fm.group(1))
        except Exception:
            fields = {}
    if not project:
        project = fields.get("project") or (rel.parts[1] if len(rel.parts) >= 3 and rel.parts[0] == "topics" else None)
    topic = fields.get("topic") or (rel.stem if rel.parts and rel.parts[0] == "topics" else p.stem)
    field_conditions = fields.get("conditions") if isinstance(fields, dict) else None
    facts = parse_facts(text, context_conditions=field_conditions if isinstance(field_conditions, dict) else None)
    return {
        "path": str(p),
        "uri": uri,
        "rel_path": rel_posix,
        "text": text,
        "sha256": sha256_text(text),
        "size": len(text.encode("utf-8")),
        "mtime": iso(_dt.datetime.fromtimestamp(p.stat().st_mtime, UTC)),
        "h1": h1,
        "schema_version": schema_version,
        "project": project,
        "topic": topic,
        "related": related,
        "version": fields.get("version"),
        "fields": fields,
        "facts": facts,
        "sections": [hm.group(2).strip() for hm in (HEADING_RE.match(l) for l in lines) if hm],
    }


def parse_sidecar(path: os.PathLike | str) -> Dict[str, Any]:
    p = Path(path)
    text = p.read_text(encoding="utf-8")
    return {
        "path": str(p),
        "text": text,
        "sha256": sha256_text(text),
        "mtime": iso(_dt.datetime.fromtimestamp(p.stat().st_mtime, UTC)),
    }


def normalize_related_target(value: str) -> Optional[str]:
    s = (value or "").strip()
    if not s:
        return None
    if s.startswith("viking://"):
        return s
    s = s.strip("\x60 ")
    if "/" in s:
        project, topic = s.split("/", 1)
        topic = topic[:-3] if topic.endswith(".md") else topic
        return f"viking://user/admin/memories/topics/{project}/{topic}.md"
    return None


def diff_operation_counts(diff: Dict[str, Any]) -> Dict[str, Any]:
    ops = diff.get("operations") or {}
    adds = ops.get("adds") or []
    updates = ops.get("updates") or []
    deletes = ops.get("deletes") or []
    by_type: Dict[str, int] = {}
    for item in adds + updates + deletes:
        mt = item.get("memory_type") or "unknown"
        by_type[mt] = by_type.get(mt, 0) + 1
    return {
        "adds": len(adds),
        "updates": len(updates),
        "deletes": len(deletes),
        "skipped": len(diff.get("skipped_operations") or []),
        "empty": not (adds or updates or deletes),
        "by_type": by_type,
        "topic_adds": sum(1 for x in adds if x.get("memory_type") == "topics"),
        "topic_updates": sum(1 for x in updates if x.get("memory_type") == "topics"),
        "topic_deletes": sum(1 for x in deletes if x.get("memory_type") == "topics"),
        "other_type_operations": sum(1 for x in adds + updates + deletes if x.get("memory_type") != "topics"),
    }
