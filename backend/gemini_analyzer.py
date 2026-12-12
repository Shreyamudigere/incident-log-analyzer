"""
Gemini AI Incident Analysis Module (Python SDK).
Sends ONLY the condensed preprocessing summary to Gemini and validates structured JSON output.
"""

from __future__ import annotations

import json
import os
import time
from typing import Any, Dict, List

from google import genai
from google.genai import types
from pydantic import BaseModel, Field, ValidationError


class TimelineEvent(BaseModel):
    timestamp: str
    severity: str = Field(pattern="^(LOW|MEDIUM|HIGH|CRITICAL|INFO|WARN|ERROR)$")
    title: str
    detail: str
    observed_evidence: str


class RootCauseHypothesis(BaseModel):
    rank: int = Field(ge=1, le=3)
    title: str
    confidence: int = Field(ge=0, le=100)
    hypothesis_summary: str
    supporting_evidence: List[str]
    evidence_gaps: str = ""


class DebuggingStep(BaseModel):
    step: str
    priority: str = Field(pattern="^(P0|P1|P2|HIGH|MEDIUM|LOW)$")
    command_or_check: str = ""
    rationale: str = ""


class IncidentAnalysisResult(BaseModel):
    incident_title: str
    incident_summary: str
    affected_service: str
    overall_severity: str = Field(pattern="^(LOW|MEDIUM|HIGH|CRITICAL)$")
    evidence_assessment: str
    timeline: List[TimelineEvent]
    root_causes: List[RootCauseHypothesis]
    debugging_steps: List[DebuggingStep]
    corrective_actions: List[str]


SYSTEM_INSTRUCTION = (
    "You are a senior Site Reliability Engineer analyzing condensed incident log summaries. "
    "Respond strictly with valid JSON matching the schema. "
    "Rules: "
    "1) Do NOT invent facts, timestamps, metrics, or filenames absent from the provided summary. "
    "2) Clearly distinguish observed log evidence from diagnostic hypotheses. "
    "3) Confidence scores (0-100) must reflect actual strength of evidence, never artificial certainty. "
    "4) Explicitly note insufficient evidence whenever logs do not prove a root cause. "
    "5) Keep every field concise and actionable."
)


def build_prompt(condensed_summary_text: str) -> str:
    return (
        "Analyze this condensed incident log summary (generated after deduplication and pattern clustering) "
        "and return structured JSON with: incident_title, incident_summary, affected_service, "
        "overall_severity (LOW|MEDIUM|HIGH|CRITICAL), evidence_assessment, chronological timeline, "
        "top 3 ranked root_causes with confidence (0-100) and supporting_evidence, debugging_steps with priorities, "
        "and potential corrective_actions.\n\n"
        f"CONDENSED_LOG_SUMMARY:\n{condensed_summary_text}"
    )


import re

DEFAULT_GEMINI_MODEL = "gemini-4-hydrogen"

MODEL_ALIASES = {
    "gemini flash": "gemini-4-hydrogen",
    "gemini 4 flash": "gemini-4-hydrogen",
    "gemini hydrogen": "gemini-4-hydrogen",
    "gemini 4 hydrogen": "gemini-4-hydrogen",
    "gemini lite": "gemini-3.5-flash-lite",
    "flash lite": "gemini-3.5-flash-lite",
    "gemini pro": "gemini-4-neon",
    "gemini 4": "gemini-4-neon",
    "gemini neon": "gemini-4-neon",
    "gemini 4 neon": "gemini-4-neon",
    "gemini carbon": "gemini-4-carbon",
    "gemini 4 carbon": "gemini-4-carbon",
    "gemini argon": "gemini-4-argon",
    "gemini 4 argon": "gemini-4-argon",
    "gemini 2.5 flash": "gemini-2.5-flash",
    "gemini 2.5 pro": "gemini-2.5-pro",
}

VALID_GEMINI_MODEL_RE = re.compile(r"^gemini-(?:2\.5|3(?:\.\d+)?|4)-[a-z0-9-]+$")


def resolve_gemini_model(raw_model: str | None) -> str:
    if not raw_model or not isinstance(raw_model, str):
        return DEFAULT_GEMINI_MODEL
    cleaned = raw_model.strip().strip("\"'").strip()
    if not cleaned:
        return DEFAULT_GEMINI_MODEL
    cleaned = re.sub(
        r"^projects/[^/]+/locations/[^/]+/publishers/google/models/",
        "",
        cleaned,
        flags=re.IGNORECASE,
    )
    cleaned = re.sub(r"^publishers/google/models/", "", cleaned, flags=re.IGNORECASE)
    cleaned = re.sub(r"^models/", "", cleaned, flags=re.IGNORECASE).strip()

    lower = cleaned.lower()
    aliased = MODEL_ALIASES.get(lower, lower)
    if not VALID_GEMINI_MODEL_RE.match(aliased):
        return DEFAULT_GEMINI_MODEL
    return aliased


def analyze_condensed_summary(condensed_summary_text: str) -> Dict[str, Any]:
    api_key = os.getenv("GEMINI_API_KEY", "").strip()
    if not api_key or api_key == "MY_GEMINI_API_KEY":
        raise RuntimeError(
            "GEMINI_API_KEY is not configured. Set GEMINI_API_KEY in environment variables or Settings > Secrets."
        )

    model_name = resolve_gemini_model(os.getenv("GEMINI_MODEL"))
    client = genai.Client(
        api_key=api_key,
        http_options={"headers": {"User-Agent": "aistudio-build"}},
    )

    last_error: Exception | None = None
    for attempt in range(3):
        try:
            response = client.models.generate_content(
                model=model_name,
                contents=build_prompt(condensed_summary_text),
                config=types.GenerateContentConfig(
                    system_instruction=SYSTEM_INSTRUCTION,
                    response_mime_type="application/json",
                    response_schema=IncidentAnalysisResult,
                ),
            )
            raw_text = (response.text or "").strip()
            if not raw_text:
                raise ValueError("Gemini returned an empty response.")

            parsed = json.loads(raw_text)
            validated = IncidentAnalysisResult.model_validate(parsed)
            data = validated.model_dump()
            data["root_causes"] = sorted(data["root_causes"], key=lambda r: r["rank"])[:3]
            data["model_used"] = model_name
            return data
        except (json.JSONDecodeError, ValidationError) as exc:
            last_error = exc
            raise ValueError(f"Invalid structured JSON from Gemini: {exc}") from exc
        except Exception as exc:
            last_error = exc
            err_msg = str(exc).lower()
            if ("429" in err_msg or "503" in err_msg or "rate" in err_msg) and attempt < 2:
                time.sleep(1.5 * (2**attempt))
                continue
            raise

    raise RuntimeError(f"Gemini analysis failed: {last_error}")
