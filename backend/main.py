"""
FastAPI Backend for Incident Log Analyzer.
Run locally via: uvicorn backend.main:app --reload --port 8000
"""

from __future__ import annotations

import json
import os
from pathlib import Path
from typing import Any, Dict, List, Optional

from dotenv import load_dotenv
from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

from backend.evaluator import load_ground_truth, score_scenario_result, summarize_evaluation
from backend.gemini_analyzer import analyze_condensed_summary
from backend.log_preprocessor import preprocess_logs

load_dotenv()

ROOT_DIR = Path(__file__).resolve().parent.parent
SAMPLES_DIR = ROOT_DIR / "samples"
MAX_LOG_BYTES = 2 * 1024 * 1024  # 2 MB safety limit

app = FastAPI(title="Incident Log Analyzer API", version="1.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


class AnalyzeRequest(BaseModel):
    logs: str
    service: Optional[str] = None
    max_patterns: int = 15


class EvaluateRequest(BaseModel):
    scenario_ids: Optional[List[str]] = None
    preprocess_only: bool = False


@app.get("/api/health")
def health() -> Dict[str, Any]:
    api_key = os.getenv("GEMINI_API_KEY", "").strip()
    return {
        "status": "ok",
        "backend": "fastapi",
        "gemini_configured": bool(api_key and api_key != "MY_GEMINI_API_KEY"),
    }


@app.get("/api/samples")
def list_samples() -> Dict[str, Any]:
    scenarios = load_ground_truth()
    items = []
    for sc in scenarios:
        path = SAMPLES_DIR / sc["file"]
        raw = path.read_text(encoding="utf-8") if path.exists() else ""
        items.append(
            {
                "id": sc["id"],
                "title": sc["title"],
                "service": sc["service"],
                "file": sc["file"],
                "description": sc["description"],
                "line_count": len([ln for ln in raw.splitlines() if ln.strip()]),
                "logs": raw,
            }
        )
    return {"samples": items}


@app.post("/api/preprocess")
def preprocess_endpoint(req: AnalyzeRequest) -> Dict[str, Any]:
    if not req.logs or not req.logs.strip():
        raise HTTPException(status_code=400, detail="Log payload cannot be empty.")
    if len(req.logs.encode("utf-8")) > MAX_LOG_BYTES:
        raise HTTPException(status_code=413, detail="Log payload exceeds 2 MB limit.")
    try:
        return preprocess_logs(req.logs, service_hint=req.service, max_patterns=req.max_patterns)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/analyze")
def analyze_endpoint(req: AnalyzeRequest) -> Dict[str, Any]:
    if not req.logs or not req.logs.strip():
        raise HTTPException(status_code=400, detail="Log payload cannot be empty.")
    if len(req.logs.encode("utf-8")) > MAX_LOG_BYTES:
        raise HTTPException(status_code=413, detail="Log payload exceeds 2 MB limit.")

    try:
        preprocessing = preprocess_logs(req.logs, service_hint=req.service, max_patterns=req.max_patterns)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    try:
        analysis = analyze_condensed_summary(preprocessing["condensed_summary_text"])
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Gemini API error: {exc}") from exc

    return {
        "preprocessing": preprocessing,
        "analysis": analysis,
    }


@app.post("/api/analyze-file")
async def analyze_file_endpoint(
    file: UploadFile = File(...),
    service: Optional[str] = Form(default=None),
) -> Dict[str, Any]:
    filename = (file.filename or "").lower()
    if not (filename.endswith(".log") or filename.endswith(".txt")):
        raise HTTPException(status_code=400, detail="Only .log and .txt files are supported.")
    raw_bytes = await file.read()
    if len(raw_bytes) > MAX_LOG_BYTES:
        raise HTTPException(status_code=413, detail="Uploaded file exceeds 2 MB limit.")
    try:
        logs = raw_bytes.decode("utf-8")
    except UnicodeDecodeError as exc:
        raise HTTPException(status_code=400, detail="Uploaded file must be valid UTF-8 text.") from exc
    return analyze_endpoint(AnalyzeRequest(logs=logs, service=service))


@app.post("/api/evaluate")
def evaluate_endpoint(req: EvaluateRequest) -> Dict[str, Any]:
    scenarios = load_ground_truth()
    if req.scenario_ids:
        wanted = set(req.scenario_ids)
        scenarios = [s for s in scenarios if s["id"] in wanted]
    if not scenarios:
        raise HTTPException(status_code=400, detail="No matching sample scenarios found.")

    results = []
    for sc in scenarios:
        raw_logs = (SAMPLES_DIR / sc["file"]).read_text(encoding="utf-8")
        prep = preprocess_logs(raw_logs, service_hint=sc.get("service"))
        if req.preprocess_only:
            results.append(score_scenario_result(sc, prep, None, error=None))
            continue
        try:
            analysis = analyze_condensed_summary(prep["condensed_summary_text"])
            results.append(score_scenario_result(sc, prep, analysis))
        except Exception as exc:
            results.append(score_scenario_result(sc, prep, None, error=str(exc)))

    return summarize_evaluation(results)
