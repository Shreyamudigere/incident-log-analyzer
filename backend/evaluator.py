#!/usr/bin/env python3
"""
Incident Log Analyzer Evaluation Module.

Compares actual preprocessing and Gemini analysis outputs against separately stored
ground-truth scenarios in samples/ground_truth.json.
Never hardcodes passing scores; distinguishes measured results from unrun/failed tests.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path
from typing import Any, Dict, List

ROOT_DIR = Path(__file__).resolve().parent.parent
SAMPLES_DIR = ROOT_DIR / "samples"
GROUND_TRUTH_PATH = SAMPLES_DIR / "ground_truth.json"

sys.path.insert(0, str(ROOT_DIR))
from backend.log_preprocessor import preprocess_logs  # noqa: E402


def load_ground_truth() -> List[Dict[str, Any]]:
    with open(GROUND_TRUTH_PATH, "r", encoding="utf-8") as f:
        data = json.load(f)
    return data.get("scenarios", [])


def score_scenario_result(
    scenario: Dict[str, Any],
    preprocessing: Dict[str, Any],
    analysis: Dict[str, Any] | None,
    error: str | None = None,
) -> Dict[str, Any]:
    """Score a single scenario against ground truth using deterministic lexical & structural matching."""
    gt = scenario["ground_truth"]
    token_opt = preprocessing.get("token_optimization", {})

    if error or not analysis:
        return {
            "scenario_id": scenario["id"],
            "title": scenario["title"],
            "status": "error" if error else "unrun",
            "error": error,
            "root_cause_matched": False,
            "root_cause_rank": None,
            "keyword_recall": 0.0,
            "matched_keywords": [],
            "missing_keywords": gt.get("required_keywords", []),
            "timeline_correctness": None,
            "matched_milestones": [],
            "severity_match": False,
            "predicted_severity": None,
            "expected_severity": gt.get("expected_severity"),
            "service_match": False,
            "predicted_service": None,
            "expected_service": gt.get("affected_service"),
            "predicted_primary_root_cause": None,
            "expected_root_cause": gt.get("root_cause_summary"),
            "original_tokens": token_opt.get("original_tokens", 0),
            "condensed_tokens": token_opt.get("condensed_tokens", 0),
            "token_reduction_pct": token_opt.get("reduction_percentage", 0.0),
        }

    root_causes = analysis.get("root_causes") or []
    primary_rc = root_causes[0] if root_causes else {}
    primary_text = " ".join(
        [
            str(analysis.get("incident_title", "")),
            str(analysis.get("incident_summary", "")),
            str(primary_rc.get("title", "")),
            str(primary_rc.get("hypothesis_summary", "")),
            " ".join(str(e) for e in primary_rc.get("supporting_evidence", [])),
        ]
    ).lower()

    required_kw = [k.lower() for k in gt.get("required_keywords", [])]
    matched_kw = [k for k in required_kw if k in primary_text]
    missing_kw = [k for k in required_kw if k not in primary_text]
    kw_recall = round(len(matched_kw) / max(1, len(required_kw)), 2)

    # Check if primary root cause identifies the ground-truth concept (>= 45% keyword coverage)
    primary_matched = kw_recall >= 0.45

    matched_rank = 1 if primary_matched else None
    if not primary_matched:
        for idx, rc in enumerate(root_causes[1:], start=2):
            rc_text = f"{rc.get('title', '')} {rc.get('hypothesis_summary', '')} {' '.join(rc.get('supporting_evidence', []))}".lower()
            rc_hits = sum(1 for k in required_kw if k in rc_text)
            if rc_hits / max(1, len(required_kw)) >= 0.45:
                matched_rank = idx
                break

    # Timeline correctness: check chronological order & milestone coverage
    timeline = analysis.get("timeline") or []
    timeline_text = " ".join(
        f"{ev.get('timestamp', '')} {ev.get('title', '')} {ev.get('detail', '')} {ev.get('observed_evidence', '')}"
        for ev in timeline
    ).lower()
    expected_milestones = [m.lower() for m in gt.get("expected_timeline_milestones", [])]
    matched_milestones = [m for m in expected_milestones if m in timeline_text]
    timestamps = [str(ev.get("timestamp", "")).strip() for ev in timeline if ev.get("timestamp")]
    chronological = timestamps == sorted(timestamps) if len(timestamps) >= 2 else bool(timeline)
    milestone_ratio = len(matched_milestones) / max(1, len(expected_milestones))
    timeline_score = round((0.7 * milestone_ratio + (0.3 if chronological else 0.0)) * 100, 1)

    pred_sev = str(analysis.get("overall_severity", "")).upper()
    exp_sev = str(gt.get("expected_severity", "")).upper()
    sev_match = pred_sev == exp_sev

    pred_svc = str(analysis.get("affected_service", "")).lower()
    exp_svc = str(gt.get("affected_service", "")).lower()
    svc_match = exp_svc in pred_svc or pred_svc in exp_svc

    return {
        "scenario_id": scenario["id"],
        "title": scenario["title"],
        "status": "measured",
        "error": None,
        "root_cause_matched": primary_matched,
        "root_cause_rank": matched_rank,
        "keyword_recall": kw_recall,
        "matched_keywords": matched_kw,
        "missing_keywords": missing_kw,
        "timeline_correctness": timeline_score,
        "chronological_order": chronological,
        "matched_milestones": matched_milestones,
        "severity_match": sev_match,
        "predicted_severity": pred_sev,
        "expected_severity": exp_sev,
        "service_match": svc_match,
        "predicted_service": analysis.get("affected_service"),
        "expected_service": gt.get("affected_service"),
        "predicted_primary_root_cause": primary_rc.get("title") or analysis.get("incident_title"),
        "expected_root_cause": gt.get("root_cause_summary"),
        "original_tokens": token_opt.get("original_tokens", 0),
        "condensed_tokens": token_opt.get("condensed_tokens", 0),
        "token_reduction_pct": token_opt.get("reduction_percentage", 0.0),
    }


def summarize_evaluation(results: List[Dict[str, Any]]) -> Dict[str, Any]:
    measured = [r for r in results if r["status"] == "measured"]
    failed = [r for r in results if r["status"] == "error"]
    unrun = [r for r in results if r["status"] == "unrun"]

    total_scenarios = len(results)
    measured_count = len(measured)

    primary_accuracy = (
        round(sum(1 for r in measured if r["root_cause_matched"]) / measured_count * 100, 1)
        if measured_count
        else None
    )
    avg_timeline = (
        round(sum(r["timeline_correctness"] for r in measured if r["timeline_correctness"] is not None) / measured_count, 1)
        if measured_count
        else None
    )
    avg_reduction = (
        round(sum(r["token_reduction_pct"] for r in results if r["original_tokens"] > 0) / max(1, len([r for r in results if r["original_tokens"] > 0])), 1)
        if results
        else 0.0
    )

    return {
        "total_scenarios": total_scenarios,
        "measured_count": measured_count,
        "failed_count": len(failed),
        "unrun_count": len(unrun),
        "primary_root_cause_accuracy_pct": primary_accuracy,
        "avg_timeline_correctness_pct": avg_timeline,
        "avg_token_reduction_pct": avg_reduction,
        "results": results,
    }


def run_cli_evaluation(preprocess_only: bool = False) -> Dict[str, Any]:
    scenarios = load_ground_truth()
    results: List[Dict[str, Any]] = []

    if not preprocess_only:
        from backend.gemini_analyzer import analyze_condensed_summary

    for sc in scenarios:
        log_path = SAMPLES_DIR / sc["file"]
        raw_logs = log_path.read_text(encoding="utf-8")
        prep = preprocess_logs(raw_logs, service_hint=sc.get("service"))

        if preprocess_only:
            results.append(score_scenario_result(sc, prep, None, error=None))
            continue

        try:
            analysis = analyze_condensed_summary(prep["condensed_summary_text"])
            results.append(score_scenario_result(sc, prep, analysis))
        except Exception as exc:
            results.append(score_scenario_result(sc, prep, None, error=str(exc)))

    return summarize_evaluation(results)


def main() -> None:
    parser = argparse.ArgumentParser(description="Evaluate incident log analyzer against sample ground truth.")
    parser.add_argument("--preprocess-only", action="store_true", help="Run local preprocessing benchmark without calling Gemini.")
    parser.add_argument("--score-stdin", action="store_true", help="Score precomputed scenario runs passed as JSON via stdin.")
    args = parser.parse_args()

    if args.score_stdin:
        payload = json.loads(sys.stdin.read())
        scenarios_by_id = {s["id"]: s for s in load_ground_truth()}
        scored = []
        for item in payload.get("items", []):
            sc = scenarios_by_id.get(item.get("scenario_id"))
            if not sc:
                continue
            scored.append(
                score_scenario_result(
                    sc,
                    item.get("preprocessing", {}),
                    item.get("analysis"),
                    error=item.get("error"),
                )
            )
        print(json.dumps(summarize_evaluation(scored), indent=2))
        return

    summary = run_cli_evaluation(preprocess_only=args.preprocess_only)
    print(json.dumps(summary, indent=2))


if __name__ == "__main__":
    main()
