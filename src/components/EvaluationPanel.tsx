import { useState } from "react";
import { CheckCircle2, FlaskConical, Loader2, Play, XCircle } from "lucide-react";
import type { EvaluationSummary, SampleScenario } from "../types/incident";

interface EvaluationPanelProps {
  samples: SampleScenario[];
  evaluation: EvaluationSummary | null;
  onRunEvaluation: (scenarioIds: string[], preprocessOnly: boolean) => Promise<void>;
  isEvaluating: boolean;
  evalError: string | null;
}

export function EvaluationPanel({
  samples,
  evaluation,
  onRunEvaluation,
  isEvaluating,
  evalError,
}: EvaluationPanelProps) {
  const [selectedIds, setSelectedIds] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(samples.map((s) => [s.id, true]))
  );

  // Sync newly loaded samples if initial state was empty
  const activeIds = samples
    .filter((s) => selectedIds[s.id] !== false)
    .map((s) => s.id);

  const toggleId = (id: string) => {
    setSelectedIds((prev) => ({
      ...prev,
      [id]: prev[id] === false,
    }));
  };

  return (
    <div className="space-y-6">
      <section className="rounded-xl border border-slate-800 bg-[#111827] p-6">
        <div className="flex flex-wrap items-start justify-between gap-4 pb-5 border-b border-slate-800">
          <div>
            <h2 className="text-base font-semibold text-slate-100">
              Root Cause & Token Optimization Evaluation
            </h2>
            <p className="text-xs text-slate-400 mt-1 max-w-2xl">
              Runs the real Python preprocessing pipeline and Gemini analyzer against the 5 ground-truth outage scenarios in{" "}
              <code className="font-mono text-slate-300">samples/ground_truth.json</code>. Results reflect actual live runs without hardcoded mocks.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => void onRunEvaluation(activeIds, true)}
              disabled={isEvaluating || activeIds.length === 0}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg border border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800 transition-colors disabled:opacity-45 cursor-pointer whitespace-nowrap shrink-0"
            >
              <Play className="h-3.5 w-3.5 text-slate-400" />
              <span>Run Local Preprocessing Benchmark</span>
            </button>

            <button
              type="button"
              onClick={() => void onRunEvaluation(activeIds, false)}
              disabled={isEvaluating || activeIds.length === 0}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-blue-600 text-white hover:bg-blue-500 transition-colors disabled:opacity-45 cursor-pointer whitespace-nowrap shrink-0"
            >
              {isEvaluating ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <FlaskConical className="h-3.5 w-3.5" />
              )}
              <span>{isEvaluating ? "Evaluating Scenarios..." : "Run Full Gemini Evaluation"}</span>
            </button>
          </div>
        </div>

        {/* Scenario selection checkboxes */}
        <div className="mt-4 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          {samples.map((s) => {
            const checked = selectedIds[s.id] !== false;
            return (
              <label
                key={s.id}
                className={`flex items-start gap-3 rounded-lg border p-3.5 cursor-pointer transition-colors ${
                  checked
                    ? "border-blue-500/40 bg-blue-500/5"
                    : "border-slate-800 bg-[#0D1424]"
                }`}
              >
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() => toggleId(s.id)}
                  className="mt-0.5 h-4 w-4 rounded border-slate-600 bg-slate-900 text-blue-500 cursor-pointer"
                />
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-slate-100">{s.title}</div>
                  <div className="text-[11px] text-slate-400 font-mono mt-0.5">
                    {s.service} · {s.line_count} lines
                  </div>
                </div>
              </label>
            );
          })}
        </div>

        {evalError && (
          <div className="mt-4 rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-3 text-xs text-red-300">
            {evalError}
          </div>
        )}
      </section>

      {/* Evaluation Metrics */}
      {evaluation && (
        <>
          <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="rounded-xl border border-slate-800 bg-[#111827] p-4">
              <div className="text-xs text-slate-400">Primary Root Cause Accuracy</div>
              <div className="mt-1.5 text-2xl font-semibold font-mono text-slate-100 tabular-nums">
                {evaluation.primary_root_cause_accuracy_pct !== null
                  ? `${evaluation.primary_root_cause_accuracy_pct}%`
                  : "Not run"}
              </div>
              <div className="mt-1 text-[11px] text-slate-500 font-mono tabular-nums">
                {evaluation.measured_count} measured · {evaluation.unrun_count} unrun ·{" "}
                {evaluation.failed_count} failed
              </div>
            </div>

            <div className="rounded-xl border border-slate-800 bg-[#111827] p-4">
              <div className="text-xs text-slate-400">Avg Timeline Correctness</div>
              <div className="mt-1.5 text-2xl font-semibold font-mono text-slate-100 tabular-nums">
                {evaluation.avg_timeline_correctness_pct !== null
                  ? `${evaluation.avg_timeline_correctness_pct}%`
                  : "Not run"}
              </div>
              <div className="mt-1 text-[11px] text-slate-500">
                Chronology & milestone coverage
              </div>
            </div>

            <div className="rounded-xl border border-slate-800 bg-[#111827] p-4">
              <div className="text-xs text-slate-400">Avg Token Reduction</div>
              <div className="mt-1.5 text-2xl font-semibold font-mono text-blue-400 tabular-nums">
                {evaluation.avg_token_reduction_pct}%
              </div>
              <div className="mt-1 text-[11px] text-slate-500">
                Measured by Python preprocessor
              </div>
            </div>

            <div className="rounded-xl border border-slate-800 bg-[#111827] p-4">
              <div className="text-xs text-slate-400">Scenarios Evaluated</div>
              <div className="mt-1.5 text-2xl font-semibold font-mono text-slate-100 tabular-nums">
                {evaluation.measured_count}/{evaluation.total_scenarios}
              </div>
              <div className="mt-1 text-[11px] text-slate-500">
                {evaluation.measured_count === 0
                  ? "Local preprocessing benchmark only"
                  : "Full end-to-end Gemini runs"}
              </div>
            </div>
          </section>

          {/* Per-scenario results */}
          <section className="rounded-xl border border-slate-800 bg-[#111827] overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-800">
              <h3 className="text-base font-semibold text-slate-100">Scenario Comparison</h3>
            </div>

            <div className="divide-y divide-slate-800">
              {evaluation.results.map((res) => (
                <div key={res.scenario_id} className="p-5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      {res.status === "measured" ? (
                        res.root_cause_matched ? (
                          <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
                        ) : (
                          <XCircle className="h-4 w-4 text-orange-400 shrink-0" />
                        )
                      ) : res.status === "error" ? (
                        <XCircle className="h-4 w-4 text-red-400 shrink-0" />
                      ) : (
                        <Play className="h-4 w-4 text-slate-500 shrink-0" />
                      )}
                      <div>
                        <div className="text-sm font-semibold text-slate-100">{res.title}</div>
                        <div className="text-xs text-slate-400 font-mono tabular-nums mt-0.5">
                          Status: {res.status.toUpperCase()} · Tokens:{" "}
                          {res.original_tokens.toLocaleString()} →{" "}
                          {res.condensed_tokens.toLocaleString()} ({res.token_reduction_pct}% saved)
                        </div>
                      </div>
                    </div>

                    {res.status === "measured" && (
                      <div className="text-xs font-mono text-slate-300 tabular-nums">
                        Keyword Recall: {Math.round(res.keyword_recall * 100)}% · Timeline:{" "}
                        {res.timeline_correctness}% · Severity:{" "}
                        {res.severity_match ? "Match" : `${res.predicted_severity} vs ${res.expected_severity}`}
                      </div>
                    )}
                  </div>

                  {res.error && (
                    <div className="rounded border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300">
                      {res.error}
                    </div>
                  )}

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                    <div className="rounded-lg border border-slate-800 bg-[#0D1424] p-3">
                      <div className="text-slate-500 mb-1">Ground Truth Root Cause</div>
                      <div className="text-slate-200 leading-relaxed">{res.expected_root_cause}</div>
                    </div>
                    <div className="rounded-lg border border-slate-800 bg-[#0D1424] p-3">
                      <div className="text-slate-500 mb-1">Predicted Primary Root Cause</div>
                      <div className="text-slate-200 leading-relaxed">
                        {res.predicted_primary_root_cause ||
                          (res.status === "unrun"
                            ? "Not run (local preprocessing benchmark mode)"
                            : "Unavailable")}
                      </div>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </section>
        </>
      )}
    </div>
  );
}
