#!/usr/bin/env python3
"""
Python Log Preprocessing Engine for On-Call Incident Log Analyzer.

General-purpose, domain-agnostic log compression pipeline:
  A. Multi-format log parsing (Nginx access/error, ISO/syslog, Python/JS/Java tracebacks, JSON, unstructured)
  B. Dynamic token normalization & exact deduplication with first/last timestamps
  C. Similarity-based error clustering across varying timestamps, IDs, and parameters
  D. Comprehensive statistics (lines, patterns, duplicates, severity & service distributions)
  E. Top-15 pattern ranking by severity, frequency, recency, and diagnostic signal
  F. Compact structured summary (incident overview, chronological timeline, ranked patterns,
     and deduplicated stack traces) minimizing LLM token usage while preserving debugging evidence
"""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import re
import sys
from collections import defaultdict
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any, Dict, List, Optional, Tuple


SEVERITY_ORDER = {
    "CRITICAL": 4,
    "ERROR": 3,
    "WARN": 2,
    "INFO": 1,
    "DEBUG": 0,
}

SEVERITY_ALIASES = {
    "CRITICAL": "CRITICAL",
    "CRIT": "CRITICAL",
    "FATAL": "CRITICAL",
    "PANIC": "CRITICAL",
    "ALERT": "CRITICAL",
    "EMERG": "CRITICAL",
    "ERROR": "ERROR",
    "ERR": "ERROR",
    "FAIL": "ERROR",
    "FAILED": "ERROR",
    "EXCEPTION": "ERROR",
    "WARN": "WARN",
    "WARNING": "WARN",
    "INFO": "INFO",
    "NOTICE": "INFO",
    "DEBUG": "DEBUG",
    "TRACE": "DEBUG",
}

CONTEXT_KEYWORDS_RE = re.compile(
    r"\b(deploy(?:ed|ment)?|release|rollout|restart(?:ed|ing)?|reload(?:ed|ing)?|"
    r"migrat(?:ion|ed)|oom-killer|killed process|circuit[- ]breaker|config(?:uration)?|"
    r"started|shutdown|terminat(?:ed|ing)|autoscal(?:e|ing)|failover|promoted|upgrad(?:e|ed))\b",
    re.IGNORECASE,
)

# Timestamp patterns
ISO_TS_RE = re.compile(
    r"^(?P<ts>\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:[.,]\d{1,6})?(?:Z|[+-]\d{2}:?\d{2})?)\s+"
)
NGINX_ERR_TS_RE = re.compile(
    r"^(?P<ts>\d{4}/\d{2}/\d{2} \d{2}:\d{2}:\d{2})\s+\[(?P<sev>[a-zA-Z]+)\]\s+(?P<msg>.*)$"
)
NGINX_ACCESS_RE = re.compile(
    r'^(?P<ip>\S+)\s+\S+\s+\S+\s+\[(?P<ts>[^\]]+)\]\s+"(?P<method>[A-Z]+)\s+(?P<path>\S+)\s+[^"]*"\s+(?P<status>\d{3})\s+(?P<bytes>\S+)(?P<rest>.*)$'
)
BRACKET_TS_RE = re.compile(
    r"^\[(?P<ts>\d{4}[-/]\d{2}[-/]\d{2}[T ]\d{2}:\d{2}:\d{2}(?:[.,]\d+)?(?:Z|[+-]\d{2}:?\d{2})?)\]\s+"
)
SYSLOG_TS_RE = re.compile(
    r"^(?P<ts>[A-Z][a-z]{2}\s+\d{1,2}\s+\d{2}:\d{2}:\d{2})\s+(?P<host>\S+)\s+(?P<svc>[a-zA-Z0-9_.\-]+)(?:\[\d+\])?:\s+(?P<msg>.*)$"
)

# Severity & service extraction after timestamp
SEV_TOKEN_RE = re.compile(
    r"^[\[\(]?(?P<sev>CRITICAL|CRIT|FATAL|PANIC|ALERT|EMERG|ERROR|ERR|WARNING|WARN|INFO|NOTICE|DEBUG|TRACE)[\]\)]?[:\-\s]+",
    re.IGNORECASE,
)
SVC_BRACKET_RE = re.compile(r"^\[(?P<svc>[a-zA-Z0-9_.\-/]{2,48})\]\s*[:\-]?\s*")
SVC_DASH_RE = re.compile(
    r"^(?P<svc>[a-zA-Z0-9_.\-]{2,40})\s+-\s+(?P<sev>CRITICAL|ERROR|WARNING|WARN|INFO|DEBUG)\s+-\s+",
    re.IGNORECASE,
)
SVC_COLON_RE = re.compile(r"^(?P<svc>[a-zA-Z][a-zA-Z0-9_.\-]{1,36}):\s+")

# Stack trace detection
TRACEBACK_START_RE = re.compile(r"^Traceback \(most recent call last\):$")
STACK_FRAME_RE = re.compile(
    r'^(?:\s+File ".*", line \d+.*|\s+at\s+\S+.*|\s+\.\.\. \d+ more|\s+raise\s+.*|\s+[a-zA-Z_][a-zA-Z0-9_.]*\(.*|\s+Caused by:.*|\s+\^+|^[a-zA-Z_][a-zA-Z0-9_.]*(?:Error|Exception|Warning|Failure|Fault):.*)$'
)
PYTHON_EXC_LINE_RE = re.compile(
    r"^(?P<exc>(?:[a-zA-Z_][a-zA-Z0-9_]*\.)*[A-Z][a-zA-Z0-9_]*(?:Error|Exception|Timeout|Failure|Fault|Warning))\s*:\s*(?P<detail>.*)$"
)

# General-purpose normalization regexes (compact 1-token placeholders)
INLINE_TS_RE = re.compile(r"\b\d{4}[-/]\d{2}[-/]\d{2}[T ]\d{2}:\d{2}:\d{2}(?:[.,]\d+)?(?:Z|[+-]\d{2}:?\d{2})?\b")
UUID_RE = re.compile(r"\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b", re.IGNORECASE)
EMAIL_RE = re.compile(r"\b[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}\b")
IP_PORT_RE = re.compile(r"\b(?:\d{1,3}\.){3}\d{1,3}(?::\d{1,5})?\b")
HEX_ID_RE = re.compile(r"\b(?:0x)?[0-9a-fA-F]{8,}\b")
PREFIXED_ID_RE = re.compile(r"\b[a-zA-Z]{2,10}[-_][a-zA-Z0-9]*\d[a-zA-Z0-9]*\b")
K8S_POD_RE = re.compile(r"\b([a-z][a-z0-9-]+)-[0-9a-f]{6,10}-[a-z0-9]{5}\b")
URL_QUERY_RE = re.compile(r"\?[^\s\"']+")
PATH_VAR_RE = re.compile(r"(/[a-zA-Z0-9._-]+)/(?:\d+|[0-9a-fA-F]{8,}|[a-z]+[-_]\d+)(?=/|\s|$|\?)")
DURATION_RE = re.compile(r"\b\d+(?:\.\d+)?\s*(?:ms|us|ns|sec|secs|min|s|m)\b", re.IGNORECASE)
NGINX_CONN_RE = re.compile(r"\*\d+\b")
PID_TID_RE = re.compile(r"\b\d+#\d+\b")
QUOTED_CLIENT_RE = re.compile(r"client:\s*[^,]+")
KV_DYNAMIC_RE = re.compile(
    r"\b(request_id|req_id|trace_id|span_id|correlation_id|session_id|user_id|order_id|tx_id|conn_id|attempt|retry|pid|tid|port|latency|duration|bytes)\s*[:=]\s*[^\s,;\]\"']+",
    re.IGNORECASE,
)
FRACTION_RE = re.compile(r"\b\d+/\d+\b")
ANY_NUM_RE = re.compile(r"(?<![a-zA-Z./_-])\b\d+(?:\.\d+)?\b")
WHITESPACE_RE = re.compile(r"\s+")

HTTP_STATUS_CODES = {"400", "401", "403", "404", "408", "409", "422", "429", "500", "502", "503", "504"}


@dataclass
class ParsedEvent:
    line_start: int
    line_end: int
    timestamp: str
    severity: str
    service: str
    message: str
    raw_lines: List[str]
    stack_trace: str = ""
    is_malformed: bool = False
    is_context_event: bool = False
    sort_ts: float = 0.0


@dataclass
class ErrorCluster:
    cluster_id: str
    normalized_signature: str
    severity: str
    service: str
    count: int = 0
    first_seen: str = ""
    last_seen: str = ""
    first_index: int = 0
    last_index: int = 0
    sample_message: str = ""
    sample_raw_line: str = ""
    stack_trace: str = ""
    line_numbers: List[int] = field(default_factory=list)
    matched_raw_lines: List[str] = field(default_factory=list)
    variants: set = field(default_factory=set)
    is_context_event: bool = False
    score: float = 0.0


def estimate_tokens(text: str) -> int:
    """Estimate LLM tokens deterministically (~4 chars/token blended with whitespace tokens)."""
    if not text:
        return 0
    char_est = len(text) / 4.0
    word_est = len(text.split()) * 1.3
    return max(1, int(round((char_est * 0.7) + (word_est * 0.3))))


def parse_ts_sort_key(ts: str, fallback_idx: int) -> float:
    if not ts:
        return float(fallback_idx)
    cleaned = ts.strip().replace(",", ".")
    formats = [
        "%Y-%m-%dT%H:%M:%S.%fZ",
        "%Y-%m-%dT%H:%M:%SZ",
        "%Y-%m-%dT%H:%M:%S.%f",
        "%Y-%m-%dT%H:%M:%S",
        "%Y-%m-%d %H:%M:%S.%f",
        "%Y-%m-%d %H:%M:%S",
        "%Y/%m/%d %H:%M:%S",
        "%d/%b/%Y:%H:%M:%S %z",
        "%d/%b/%Y:%H:%M:%S",
    ]
    for fmt in formats:
        try:
            dt = datetime.strptime(cleaned, fmt)
            return dt.timestamp()
        except ValueError:
            continue
    try:
        return datetime.fromisoformat(cleaned.replace("Z", "+00:00")).timestamp()
    except ValueError:
        return float(fallback_idx)


def shorten_timestamp(ts: str, shared_date_prefix: str) -> str:
    """Strip redundant date prefix and sub-second noise when sharing a common date."""
    if not ts:
        return ""
    compact = re.sub(r"[.,]\d+(?=Z|[+-]|$)", "", ts.strip())
    if shared_date_prefix and compact.startswith(shared_date_prefix):
        rest = compact[len(shared_date_prefix):].lstrip("T ")
        return rest or compact
    return compact


def extract_date_prefix(ts: str) -> str:
    m = re.match(r"^(\d{4}[-/]\d{2}[-/]\d{2})", ts.strip())
    return m.group(1) if m else ""


def infer_severity_from_text(text: str) -> str:
    lower = text.lower()
    if any(k in lower for k in ("critical", "fatal", "panic", "oom-killer", "out of memory", "emergency")):
        return "CRITICAL"
    if any(
        k in lower
        for k in (
            "error",
            "exception",
            "traceback",
            "failed",
            "failure",
            "refused",
            "timed out",
            "timeout",
            "unreachable",
            "exhausted",
            "broken pipe",
            "segmentation fault",
            "502 bad gateway",
            "503 service unavailable",
            "504 gateway",
        )
    ):
        return "ERROR"
    if any(
        k in lower
        for k in (
            "warn",
            "warning",
            "slow query",
            "retrying",
            "retry",
            "throttl",
            "degraded",
            "high latency",
            "deprecated",
        )
    ):
        return "WARN"
    if any(k in lower for k in ("debug", "trace")):
        return "DEBUG"
    return "INFO"


def infer_service_from_text(text: str, default_service: str) -> str:
    lower = text.lower()
    if "nginx" in lower or ("upstream" in lower and ("client:" in lower or "fastcgi" in lower or "http/" in lower)):
        return "nginx"
    if "postgres" in lower or "pgbouncer" in lower or "sqlalchemy" in lower or "psycopg" in lower:
        return default_service if default_service != "app-service" else "database-client"
    return default_service


def normalize_message(message: str) -> str:
    """
    Normalize variable values (timestamps, IDs, IPs, emails, durations, query params, numbers)
    into compact placeholders while preserving HTTP 4xx/5xx codes and exception types.
    """
    norm = message.strip()
    norm = INLINE_TS_RE.sub("<TS>", norm)
    norm = UUID_RE.sub("<ID>", norm)
    norm = EMAIL_RE.sub("<EMAIL>", norm)
    norm = IP_PORT_RE.sub("<IP>", norm)
    norm = K8S_POD_RE.sub(r"\1-<ID>", norm)
    norm = URL_QUERY_RE.sub("?<Q>", norm)
    norm = PATH_VAR_RE.sub(r"\1/<ID>", norm)
    norm = KV_DYNAMIC_RE.sub(r"\1=<*>", norm)
    norm = PREFIXED_ID_RE.sub("<ID>", norm)
    norm = HEX_ID_RE.sub("<ID>", norm)
    norm = DURATION_RE.sub("<N>ms", norm)
    norm = NGINX_CONN_RE.sub("*<N>", norm)
    norm = PID_TID_RE.sub("<PID>", norm)
    norm = QUOTED_CLIENT_RE.sub("client:<IP>", norm)
    norm = FRACTION_RE.sub("<N>/<N>", norm)

    def _num_repl(match: re.Match) -> str:
        val = match.group(0)
        if val in HTTP_STATUS_CODES:
            return val
        return "<N>"

    norm = ANY_NUM_RE.sub(_num_repl, norm)
    norm = WHITESPACE_RE.sub(" ", norm)
    return norm[:220]


def tokenize_signature(sig: str) -> set:
    # Exclude generic placeholder tokens when measuring semantic similarity
    raw_tokens = set(re.findall(r"[a-zA-Z0-9_]{2,}", sig.lower()))
    return {t for t in raw_tokens if t not in {"id", "ip", "ts", "ms", "pid", "email"}}


def jaccard_similarity(a: set, b: set) -> float:
    if not a or not b:
        return 0.0
    inter = len(a & b)
    union = len(a | b)
    return inter / union if union else 0.0


def compact_stack_trace(stack_trace: str) -> str:
    """Condense stack trace to essential frames (app frames + exception line) without losing debugging detail."""
    if not stack_trace:
        return ""
    lines = [ln.rstrip() for ln in stack_trace.splitlines() if ln.strip()]
    if not lines:
        return ""

    kept: List[str] = []
    for idx, ln in enumerate(lines):
        stripped = ln.strip()
        if idx == 0 and stripped.startswith("Traceback"):
            continue
        # Skip redundant `raise ...` echo when followed immediately by the exception line
        if stripped.startswith("raise ") and idx + 1 < len(lines) and PYTHON_EXC_LINE_RE.match(lines[idx + 1].strip()):
            continue
        # Skip noisy third-party wrapper frames if we already have app frames
        if "site-packages/" in stripped or "node_modules/" in stripped:
            if len(lines) > 4 and idx < len(lines) - 2:
                continue
        # Compress verbose File paths to basename/parent
        m = re.match(r'^File "([^"]+)", line (\d+), in (\S+)$', stripped)
        if m:
            path_parts = m.group(1).split("/")
            short_path = "/".join(path_parts[-2:]) if len(path_parts) >= 2 else m.group(1)
            kept.append(f"{short_path}:{m.group(2)}({m.group(3)})")
        else:
            # Skip intermediate source code line immediately following a File frame
            if kept and not PYTHON_EXC_LINE_RE.match(stripped) and idx < len(lines) - 1 and re.match(r'^[^\s].*\(.*\)$', stripped):
                continue
            kept.append(stripped)

    if len(kept) > 5:
        kept = kept[:2] + ["..."] + kept[-3:]
    return " -> ".join(kept)[:280]


def parse_single_line(line: str, line_no: int, default_service: str) -> Tuple[ParsedEvent, bool]:
    """Parse one raw log line. Returns (ParsedEvent, is_structured)."""
    stripped = line.strip()

    # 1. JSON log line
    if stripped.startswith("{") and stripped.endswith("}"):
        try:
            obj = json.loads(stripped)
            if isinstance(obj, dict):
                ts = str(obj.get("timestamp") or obj.get("ts") or obj.get("time") or obj.get("@timestamp") or "")
                raw_sev = str(obj.get("level") or obj.get("severity") or obj.get("lvl") or "").upper()
                sev = SEVERITY_ALIASES.get(raw_sev, infer_severity_from_text(stripped))
                svc = str(obj.get("service") or obj.get("logger") or obj.get("component") or default_service)
                msg = str(obj.get("message") or obj.get("msg") or obj.get("error") or stripped)
                stack = str(obj.get("stack") or obj.get("traceback") or "")
                return (
                    ParsedEvent(
                        line_start=line_no,
                        line_end=line_no,
                        timestamp=ts,
                        severity=sev,
                        service=svc,
                        message=msg,
                        raw_lines=[line],
                        stack_trace=stack,
                        is_context_event=bool(CONTEXT_KEYWORDS_RE.search(msg)),
                        sort_ts=parse_ts_sort_key(ts, line_no),
                    ),
                    True,
                )
        except json.JSONDecodeError:
            pass

    # 2. Nginx error log
    m = NGINX_ERR_TS_RE.match(stripped)
    if m:
        ts = m.group("ts")
        raw_sev = m.group("sev").upper()
        sev = SEVERITY_ALIASES.get(raw_sev, "ERROR")
        msg = m.group("msg").strip()
        return (
            ParsedEvent(
                line_start=line_no,
                line_end=line_no,
                timestamp=ts,
                severity=sev,
                service="nginx",
                message=msg,
                raw_lines=[line],
                is_context_event=bool(CONTEXT_KEYWORDS_RE.search(msg)),
                sort_ts=parse_ts_sort_key(ts, line_no),
            ),
            True,
        )

    # 3. Nginx access log
    m = NGINX_ACCESS_RE.match(stripped)
    if m:
        ts = m.group("ts")
        status = int(m.group("status"))
        method = m.group("method")
        path = m.group("path")
        rest = m.group("rest").strip()
        sev = "ERROR" if status >= 500 else ("WARN" if status >= 400 else "INFO")
        rt_match = re.search(r"rt=(\d+(?:\.\d+)?)", rest)
        rt_str = f" rt={rt_match.group(1)}s" if rt_match else ""
        msg = f"{method} {path} -> HTTP {status}{rt_str}"
        return (
            ParsedEvent(
                line_start=line_no,
                line_end=line_no,
                timestamp=ts,
                severity=sev,
                service="nginx-access",
                message=msg,
                raw_lines=[line],
                is_context_event=(status >= 500),
                sort_ts=parse_ts_sort_key(ts, line_no),
            ),
            True,
        )

    # 4. ISO8601, Bracketed, or Syslog timestamp
    ts = ""
    rest = stripped
    structured = False

    iso_m = ISO_TS_RE.match(stripped)
    if iso_m:
        ts = iso_m.group("ts")
        rest = stripped[iso_m.end():].strip()
        structured = True
    else:
        br_m = BRACKET_TS_RE.match(stripped)
        if br_m:
            ts = br_m.group("ts")
            rest = stripped[br_m.end():].strip()
            structured = True
        else:
            sys_m = SYSLOG_TS_RE.match(stripped)
            if sys_m:
                ts = sys_m.group("ts")
                svc = sys_m.group("svc")
                msg = sys_m.group("msg").strip()
                sev = infer_severity_from_text(msg)
                return (
                    ParsedEvent(
                        line_start=line_no,
                        line_end=line_no,
                        timestamp=ts,
                        severity=sev,
                        service=svc,
                        message=msg,
                        raw_lines=[line],
                        is_context_event=bool(CONTEXT_KEYWORDS_RE.search(msg)),
                        sort_ts=parse_ts_sort_key(ts, line_no),
                    ),
                    True,
                )

    sev = ""
    svc = default_service

    dash_m = SVC_DASH_RE.match(rest)
    if dash_m:
        svc = dash_m.group("svc")
        sev = SEVERITY_ALIASES.get(dash_m.group("sev").upper(), "INFO")
        rest = rest[dash_m.end():].strip()
    else:
        sev_m = SEV_TOKEN_RE.match(rest)
        if sev_m:
            sev = SEVERITY_ALIASES.get(sev_m.group("sev").upper(), "INFO")
            rest = rest[sev_m.end():].strip()

        svc_m = SVC_BRACKET_RE.match(rest)
        if svc_m:
            svc = svc_m.group("svc")
            rest = rest[svc_m.end():].strip()
        else:
            col_m = SVC_COLON_RE.match(rest)
            if col_m and col_m.group("svc").upper() not in SEVERITY_ALIASES:
                cand = col_m.group("svc")
                if not cand.endswith(("Error", "Exception", "Warning", "Timeout")):
                    svc = cand
                    rest = rest[col_m.end():].strip()

        if not sev:
            sev_m2 = SEV_TOKEN_RE.match(rest)
            if sev_m2:
                sev = SEVERITY_ALIASES.get(sev_m2.group("sev").upper(), "INFO")
                rest = rest[sev_m2.end():].strip()

    if not sev:
        sev = infer_severity_from_text(rest or stripped)

    if svc == default_service:
        svc = infer_service_from_text(rest or stripped, default_service)

    is_malformed = not structured and sev == "INFO" and len(stripped) < 12

    return (
        ParsedEvent(
            line_start=line_no,
            line_end=line_no,
            timestamp=ts,
            severity=sev,
            service=svc or default_service,
            message=rest or stripped,
            raw_lines=[line],
            is_malformed=is_malformed,
            is_context_event=bool(CONTEXT_KEYWORDS_RE.search(rest or stripped)),
            sort_ts=parse_ts_sort_key(ts, line_no),
        ),
        structured,
    )


def parse_logs(raw_logs: str, service_hint: Optional[str] = None) -> Tuple[List[ParsedEvent], int, int]:
    """Parse raw multi-line logs into structured ParsedEvent items with stack trace grouping."""
    default_service = (service_hint or "").strip() or "app-service"
    lines = raw_logs.splitlines()
    non_empty_count = sum(1 for ln in lines if ln.strip())
    events: List[ParsedEvent] = []
    malformed_count = 0

    i = 0
    n = len(lines)
    while i < n:
        raw_line = lines[i]
        stripped = raw_line.strip()
        if not stripped:
            i += 1
            continue

        # Detect standalone Python Traceback start
        if TRACEBACK_START_RE.match(stripped):
            tb_lines = [raw_line]
            j = i + 1
            while j < n:
                nxt = lines[j]
                nxt_s = nxt.strip()
                if not nxt_s:
                    break
                if nxt.startswith((" ", "\t")) or PYTHON_EXC_LINE_RE.match(nxt_s) or STACK_FRAME_RE.match(nxt_s):
                    tb_lines.append(nxt)
                    j += 1
                    if PYTHON_EXC_LINE_RE.match(nxt_s):
                        break
                else:
                    break

            tb_text = "\n".join(tb_lines)
            exc_line = tb_lines[-1].strip() if tb_lines else "Python Traceback"

            if events and events[-1].severity in ("ERROR", "CRITICAL") and not events[-1].stack_trace:
                events[-1].stack_trace = tb_text
                events[-1].line_end = j
                events[-1].raw_lines.extend(tb_lines)
                if exc_line and exc_line not in events[-1].message:
                    events[-1].message = f"{events[-1].message} | {exc_line}"
            else:
                events.append(
                    ParsedEvent(
                        line_start=i + 1,
                        line_end=j,
                        timestamp=events[-1].timestamp if events else "",
                        severity="ERROR",
                        service=events[-1].service if events else default_service,
                        message=exc_line,
                        raw_lines=tb_lines,
                        stack_trace=tb_text,
                        sort_ts=events[-1].sort_ts if events else float(i + 1),
                    )
                )
            i = j
            continue

        # Detect indented stack frames belonging to previous event
        if (
            events
            and (raw_line.startswith(("    at ", "\tat ", "  File ", "Caused by:")) or STACK_FRAME_RE.match(raw_line))
            and not ISO_TS_RE.match(stripped)
            and not NGINX_ERR_TS_RE.match(stripped)
        ):
            prev = events[-1]
            prev.stack_trace = (prev.stack_trace + "\n" + raw_line).strip()
            prev.line_end = i + 1
            prev.raw_lines.append(raw_line)
            if prev.severity in ("INFO", "DEBUG"):
                prev.severity = "ERROR"
            i += 1
            continue

        evt, _structured = parse_single_line(raw_line, i + 1, default_service)
        if evt.is_malformed:
            malformed_count += 1
        events.append(evt)
        i += 1

    return events, non_empty_count, malformed_count


def build_condensed_summary(
    raw_logs: str,
    events: List[ParsedEvent],
    selected: List[ErrorCluster],
    non_empty_lines: int,
    unique_patterns: int,
    duplicate_occurrences: int,
    severity_counts: Dict[str, int],
    service_distribution: List[Dict[str, Any]],
    time_start: str,
    time_end: str,
    service_hint: Optional[str],
) -> Tuple[Dict[str, Any], str]:
    """
    Build a concise structured summary containing Incident Overview, Timeline of Important Events,
    Top Ranked Patterns, and Deduplicated Stack Traces.
    Ensures compact token usage so condensed output does not bloat beyond the raw input.
    """
    primary_service = service_hint or (service_distribution[0]["service"] if service_distribution else "app-service")

    # Determine if all timestamps share one YYYY-MM-DD date so we can strip repetitive date prefixes
    all_dates = {extract_date_prefix(ts) for ts in (time_start, time_end) if extract_date_prefix(ts)}
    shared_date = next(iter(all_dates)) if len(all_dates) == 1 else ""

    # Decide which patterns go into the Gemini prompt:
    # Preserve CRITICAL/ERROR/WARN and context-relevant INFO; omit noisy routine INFO/DEBUG if any errors/warnings exist
    has_anomalies = any(c.severity in ("CRITICAL", "ERROR", "WARN") for c in selected)
    prompt_patterns = [
        c
        for c in selected
        if (not has_anomalies) or c.severity in ("CRITICAL", "ERROR", "WARN") or c.is_context_event
    ][:15]
    if not prompt_patterns:
        prompt_patterns = selected[:15]

    # Build chronological Timeline of Important Events referencing pattern indices (avoids repeating full message twice)
    pattern_rank_by_id = {p.cluster_id: idx for idx, p in enumerate(prompt_patterns, start=1)}
    timeline_candidates: List[Tuple[int, str, str, str, int, str]] = []
    for c in prompt_patterns:
        ts_short = shorten_timestamp(c.first_seen, shared_date) or f"line:{c.line_numbers[0] if c.line_numbers else c.first_index + 1}"
        base_msg = c.normalized_signature.split(" | ")[0]
        short_label = base_msg if len(base_msg) <= 48 else base_msg[:45].rsplit(" ", 1)[0]
        rank_num = pattern_rank_by_id[c.cluster_id]
        timeline_candidates.append((c.first_index, ts_short, c.severity, c.service, rank_num, short_label))

    timeline_candidates.sort(key=lambda item: item[0])
    if len(timeline_candidates) > 8:
        head = timeline_candidates[:2]
        tail = timeline_candidates[-1:]
        middle = sorted(
            timeline_candidates[2:-1],
            key=lambda x: SEVERITY_ORDER.get(x[2], 0),
            reverse=True,
        )[:5]
        timeline_entries = sorted(head + middle + tail, key=lambda x: x[0])
    else:
        timeline_entries = timeline_candidates

    # Deduplicate stack traces across patterns
    trace_map: Dict[str, int] = {}
    unique_traces: List[Tuple[int, str]] = []
    for p in prompt_patterns:
        if p.stack_trace:
            comp_tb = compact_stack_trace(p.stack_trace)
            if comp_tb and comp_tb not in trace_map:
                trace_id = len(unique_traces) + 1
                trace_map[comp_tb] = trace_id
                unique_traces.append((trace_id, comp_tb))

    single_service = len(service_distribution) <= 1

    # Structured dict for UI / API consumers
    structured_summary = {
        "incident_overview": {
            "service": primary_service,
            "time_window": {"start": time_start, "end": time_end},
            "total_lines": non_empty_lines,
            "parsed_events": len(events),
            "unique_patterns": unique_patterns,
            "duplicate_occurrences": duplicate_occurrences,
            "severity_counts": {k: v for k, v in severity_counts.items() if v > 0},
            "services": service_distribution[:6],
        },
        "timeline": [
            {"timestamp": ts, "severity": sev, "service": svc, "pattern_ref": f"#{rank}", "event": msg}
            for _, ts, sev, svc, rank, msg in timeline_entries
        ],
        "top_patterns": [
            {
                "rank": idx,
                "severity": p.severity,
                "service": p.service,
                "count": p.count,
                "first_seen": p.first_seen,
                "last_seen": p.last_seen,
                "pattern": p.normalized_signature,
                **({"trace_ref": f"tb#{trace_map[compact_stack_trace(p.stack_trace)]}"} if p.stack_trace and compact_stack_trace(p.stack_trace) in trace_map else {}),
            }
            for idx, p in enumerate(prompt_patterns, start=1)
        ],
        **({"stack_traces": {f"tb#{tid}": tb for tid, tb in unique_traces}} if unique_traces else {}),
    }

    # Ultra-compact plain structured text payload sent to Gemini
    sev_str = ",".join(f"{k}:{v}" for k, v in severity_counts.items() if v > 0)
    t_start_clean = shorten_timestamp(time_start, "") if time_start else ""
    t_end_clean = shorten_timestamp(time_end, shared_date) if time_end else ""
    window_str = f"{t_start_clean}..{t_end_clean}" if t_start_clean else "unknown"

    overview_line = (
        f"OVERVIEW svc={primary_service} win={window_str} "
        f"lines={non_empty_lines} uniq={unique_patterns} dup={duplicate_occurrences} sev=[{sev_str}]"
    )
    if not single_service:
        svc_str = ",".join(f"{s['service']}:{s['errors']}err/{s['total']}" for s in service_distribution[:5])
        overview_line += f" svcs=[{svc_str}]"

    lines_out: List[str] = [overview_line, "TIMELINE:"]
    for _, ts, sev, svc, rank, msg in timeline_entries:
        svc_prefix = "" if single_service else f"[{svc}] "
        lines_out.append(f"- {ts} {sev} #{rank} {svc_prefix}{msg}")

    lines_out.append("TOP_PATTERNS:")
    for idx, p in enumerate(prompt_patterns, start=1):
        t1 = shorten_timestamp(p.first_seen, shared_date)
        t2 = shorten_timestamp(p.last_seen, shared_date)
        if t1 and t2 and t1 != t2 and p.count > 1:
            t_range = f" ({t1}..{t2})"
        elif t1:
            t_range = f" @{t1}"
        else:
            t_range = ""
        svc_tag = "" if single_service else f" {p.service}"
        tb_tag = ""
        if p.stack_trace:
            comp_tb = compact_stack_trace(p.stack_trace)
            if comp_tb in trace_map:
                tb_tag = f" [tb#{trace_map[comp_tb]}]"
        lines_out.append(f"{idx}. [{p.severity} x{p.count}]{svc_tag}{t_range}: {p.normalized_signature}{tb_tag}")

    if unique_traces:
        lines_out.append("STACK_TRACES:")
        for tid, tb in unique_traces[:5]:
            lines_out.append(f"tb#{tid}: {tb}")

    condensed_text = "\n".join(lines_out)

    # Budget safeguard: for small/dense inputs, avoid echoing pattern text inside TIMELINE
    raw_tokens = estimate_tokens(raw_logs)
    if raw_tokens > 0 and estimate_tokens(condensed_text) >= raw_tokens:
        trimmed_patterns = prompt_patterns[: max(4, len(prompt_patterns) // 2)] if len(prompt_patterns) > 4 else prompt_patterns
        compact_lines: List[str] = [overview_line, "TIMELINE:"]
        for _, ts, sev, svc, rank, _msg in timeline_entries[:6]:
            svc_prefix = "" if single_service else f"[{svc}] "
            compact_lines.append(f"- {ts} {sev} #{rank}{(' ' + svc_prefix.strip()) if svc_prefix else ''}")
        compact_lines.append("TOP_PATTERNS:")
        for idx, p in enumerate(trimmed_patterns, start=1):
            t1 = shorten_timestamp(p.first_seen, shared_date)
            t_tag = f" @{t1}" if t1 else ""
            svc_tag = "" if single_service else f" {p.service}"
            compact_lines.append(f"{idx}. [{p.severity} x{p.count}]{svc_tag}{t_tag}: {p.normalized_signature[:140]}")
        if unique_traces:
            compact_lines.append("STACK_TRACES:")
            for tid, tb in unique_traces[:3]:
                compact_lines.append(f"tb#{tid}: {tb[:200]}")
        candidate = "\n".join(compact_lines)
        if estimate_tokens(candidate) < estimate_tokens(condensed_text):
            condensed_text = candidate

    return structured_summary, condensed_text


def preprocess_logs(
    raw_logs: str,
    service_hint: Optional[str] = None,
    max_patterns: int = 15,
) -> Dict[str, Any]:
    """
    Full Python log preprocessing pipeline.
    Returns statistics, ranked patterns, local inspection mapping, and token-optimized Gemini payload.
    """
    if not raw_logs or not raw_logs.strip():
        raise ValueError("Log input is empty.")

    events, non_empty_lines, malformed_lines = parse_logs(raw_logs, service_hint)
    if not events:
        raise ValueError("No valid log entries could be parsed.")

    severity_counts: Dict[str, int] = {k: 0 for k in ("CRITICAL", "ERROR", "WARN", "INFO", "DEBUG")}
    service_stats: Dict[str, Dict[str, int]] = defaultdict(lambda: {"total": 0, "errors": 0, "warnings": 0})

    exact_groups: Dict[Tuple[str, str, str], ErrorCluster] = {}
    timestamps: List[Tuple[float, str]] = []

    for idx, evt in enumerate(events):
        sev = evt.severity if evt.severity in severity_counts else "INFO"
        severity_counts[sev] += 1
        svc = evt.service or (service_hint or "app-service")
        service_stats[svc]["total"] += 1
        if sev in ("CRITICAL", "ERROR"):
            service_stats[svc]["errors"] += 1
        elif sev == "WARN":
            service_stats[svc]["warnings"] += 1

        if evt.timestamp:
            timestamps.append((evt.sort_ts, evt.timestamp))

        norm_sig = normalize_message(evt.message)
        key = (sev, svc, norm_sig)

        if key not in exact_groups:
            cid = hashlib.sha1(f"{sev}|{svc}|{norm_sig}".encode("utf-8")).hexdigest()[:10]
            exact_groups[key] = ErrorCluster(
                cluster_id=f"pat_{cid}",
                normalized_signature=norm_sig,
                severity=sev,
                service=svc,
                count=0,
                first_seen=evt.timestamp,
                last_seen=evt.timestamp,
                first_index=idx,
                last_index=idx,
                sample_message=evt.message[:400],
                sample_raw_line=evt.raw_lines[0][:500] if evt.raw_lines else evt.message[:400],
                stack_trace=evt.stack_trace[:1200] if evt.stack_trace else "",
                is_context_event=evt.is_context_event,
            )

        grp = exact_groups[key]
        grp.count += 1
        if evt.timestamp:
            if not grp.first_seen:
                grp.first_seen = evt.timestamp
            grp.last_seen = evt.timestamp
        grp.last_index = idx
        if evt.stack_trace and not grp.stack_trace:
            grp.stack_trace = evt.stack_trace[:1200]
        if evt.is_context_event:
            grp.is_context_event = True
        grp.variants.add(evt.message[:200])
        if len(grp.line_numbers) < 50:
            grp.line_numbers.append(evt.line_start)
        if len(grp.matched_raw_lines) < 25:
            snippet = "\n".join(evt.raw_lines)
            grp.matched_raw_lines.append(snippet[:700])

    # Second pass: similarity-based clustering within same severity & service
    clustered: List[ErrorCluster] = []
    token_cache: List[set] = []

    for grp in sorted(exact_groups.values(), key=lambda g: g.count, reverse=True):
        sig_tokens = tokenize_signature(grp.normalized_signature)
        merged = False
        if grp.severity in ("CRITICAL", "ERROR", "WARN", "INFO") and len(sig_tokens) >= 3:
            for c_idx, existing in enumerate(clustered):
                if existing.severity == grp.severity and existing.service == grp.service:
                    sim = jaccard_similarity(sig_tokens, token_cache[c_idx])
                    if sim >= 0.65:
                        existing.count += grp.count
                        if grp.first_index < existing.first_index:
                            existing.first_index = grp.first_index
                            if grp.first_seen:
                                existing.first_seen = grp.first_seen
                        if grp.last_index > existing.last_index:
                            existing.last_index = grp.last_index
                            if grp.last_seen:
                                existing.last_seen = grp.last_seen
                        if grp.stack_trace and not existing.stack_trace:
                            existing.stack_trace = grp.stack_trace
                        if grp.is_context_event:
                            existing.is_context_event = True
                        existing.variants.update(grp.variants)
                        for ln in grp.line_numbers:
                            if len(existing.line_numbers) < 50 and ln not in existing.line_numbers:
                                existing.line_numbers.append(ln)
                        for raw_l in grp.matched_raw_lines:
                            if len(existing.matched_raw_lines) < 25:
                                existing.matched_raw_lines.append(raw_l)
                        merged = True
                        break
        if not merged:
            clustered.append(grp)
            token_cache.append(sig_tokens)

    # Rank clusters using severity, frequency, recency, stack trace, and context relevance
    total_events = max(1, len(events))
    sev_weights = {"CRITICAL": 100.0, "ERROR": 55.0, "WARN": 20.0, "INFO": 3.0, "DEBUG": 1.0}

    for c in clustered:
        base = sev_weights.get(c.severity, 3.0)
        freq_score = math.log1p(c.count) * 18.0
        recency_score = (c.last_index / total_events) * 20.0
        stack_bonus = 22.0 if c.stack_trace else 0.0
        context_bonus = 28.0 if (c.is_context_event and c.severity == "INFO") else 0.0
        c.score = round(base + freq_score + recency_score + stack_bonus + context_bonus, 2)

    clustered.sort(key=lambda c: c.score, reverse=True)

    # Select top 10-15 patterns for UI and analysis
    limit = max(10, min(15, max_patterns))
    selected: List[ErrorCluster] = []
    non_info = [c for c in clustered if c.severity in ("CRITICAL", "ERROR", "WARN")]
    context_info = [c for c in clustered if c.severity == "INFO" and c.is_context_event]
    other_info = [c for c in clustered if c.severity in ("INFO", "DEBUG") and not c.is_context_event]

    for c in non_info[:limit]:
        selected.append(c)
    for c in context_info[:3]:
        if len(selected) < limit:
            selected.append(c)
    for c in other_info:
        if len(selected) >= limit:
            break
        selected.append(c)

    selected.sort(key=lambda c: c.score, reverse=True)

    unique_patterns = len(clustered)
    duplicate_occurrences = max(0, len(events) - unique_patterns)

    timestamps.sort(key=lambda t: t[0])
    time_start = timestamps[0][1] if timestamps else ""
    time_end = timestamps[-1][1] if timestamps else ""

    service_distribution = [
        {
            "service": svc,
            "total": counts["total"],
            "errors": counts["errors"],
            "warnings": counts["warnings"],
        }
        for svc, counts in sorted(
            service_stats.items(),
            key=lambda kv: (kv[1]["errors"], kv[1]["total"]),
            reverse=True,
        )
    ]

    condensed_summary, condensed_text = build_condensed_summary(
        raw_logs=raw_logs,
        events=events,
        selected=selected,
        non_empty_lines=non_empty_lines,
        unique_patterns=unique_patterns,
        duplicate_occurrences=duplicate_occurrences,
        severity_counts=severity_counts,
        service_distribution=service_distribution,
        time_start=time_start,
        time_end=time_end,
        service_hint=service_hint,
    )

    original_tokens = estimate_tokens(raw_logs)
    condensed_tokens = estimate_tokens(condensed_text)
    if original_tokens > 0:
        reduction_pct = round(max(0.0, (1.0 - (condensed_tokens / original_tokens)) * 100.0), 1)
    else:
        reduction_pct = 0.0

    ui_patterns = [
        {
            "cluster_id": p.cluster_id,
            "severity": p.severity,
            "service": p.service,
            "count": p.count,
            "variant_count": len(p.variants),
            "first_seen": p.first_seen,
            "last_seen": p.last_seen,
            "normalized_signature": p.normalized_signature,
            "sample_message": p.sample_message,
            "stack_trace": p.stack_trace,
            "score": p.score,
            "line_numbers": p.line_numbers,
            "matched_raw_lines": p.matched_raw_lines,
        }
        for p in selected
    ]

    return {
        "statistics": {
            "total_lines": non_empty_lines,
            "raw_line_count": len(raw_logs.splitlines()),
            "parsed_events": len(events),
            "unique_patterns": unique_patterns,
            "duplicate_occurrences": duplicate_occurrences,
            "malformed_lines": malformed_lines,
            "severity_counts": severity_counts,
            "service_distribution": service_distribution,
            "time_range": {"start": time_start, "end": time_end},
        },
        "token_optimization": {
            "original_tokens": original_tokens,
            "condensed_tokens": condensed_tokens,
            "reduction_percentage": reduction_pct,
            "original_chars": len(raw_logs),
            "condensed_chars": len(condensed_text),
        },
        "patterns": ui_patterns,
        "condensed_summary": condensed_summary,
        "condensed_summary_text": condensed_text,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Preprocess raw incident logs into structured patterns.")
    parser.add_argument("--file", type=str, help="Path to log file (reads stdin if omitted)")
    parser.add_argument("--service", type=str, default="", help="Optional service name hint")
    parser.add_argument("--max-patterns", type=int, default=15, help="Max patterns (10-15)")
    args = parser.parse_args()

    try:
        if args.file:
            with open(args.file, "r", encoding="utf-8", errors="replace") as f:
                raw_logs = f.read()
        else:
            payload = sys.stdin.read()
            if payload.strip().startswith("{"):
                try:
                    data = json.loads(payload)
                    raw_logs = data.get("logs", "")
                    if not args.service:
                        args.service = data.get("service", "") or ""
                except json.JSONDecodeError:
                    raw_logs = payload
            else:
                raw_logs = payload

        result = preprocess_logs(raw_logs, service_hint=args.service or None, max_patterns=args.max_patterns)
        sys.stdout.write(json.dumps(result, ensure_ascii=False))
    except Exception as exc:
        sys.stderr.write(json.dumps({"error": str(exc)}))
        sys.exit(1)


if __name__ == "__main__":
    main()
