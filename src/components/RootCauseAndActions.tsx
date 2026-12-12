import { useState } from "react";
import { Check, ChevronDown, ChevronRight, Copy, Search, Wrench } from "lucide-react";
import type { IncidentAnalysis } from "../types/incident";

interface RootCauseAndActionsProps {
  analysis: IncidentAnalysis;
  checkedSteps: Record<number, boolean>;
  onToggleStep: (index: number) => void;
  onInspectLogsTab: () => void;
}

const PRIORITY_STYLES: Record<string, string> = {
  P0: "text-red-400 border-red-500/30 bg-red-500/10",
  P1: "text-orange-400 border-orange-500/30 bg-orange-500/10",
  P2: "text-yellow-400 border-yellow-500/30 bg-yellow-500/10",
};

export function RootCauseAndActions({
  analysis,
  checkedSteps,
  onToggleStep,
  onInspectLogsTab,
}: RootCauseAndActionsProps) {
  const [expandedCauses, setExpandedCauses] = useState<Record<number, boolean>>({ 0: true });
  const [copiedIdx, setCopiedIdx] = useState<number | null>(null);

  const toggleCause = (idx: number) => {
    setExpandedCauses((prev) => ({ ...prev, [idx]: !prev[idx] }));
  };

  const handleCopyCommand = (idx: number, text: string) => {
    void navigator.clipboard?.writeText(text);
    setCopiedIdx(idx);
    setTimeout(() => setCopiedIdx(null), 1500);
  };

  const completedCount = analysis.debugging_steps.filter((_, idx) => checkedSteps[idx]).length;

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
      {/* C. Root Cause Analysis (Top 3 ranked hypotheses) */}
      <section className="xl:col-span-7 rounded-xl border border-slate-800 bg-[#111827] p-6">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-800">
          <div>
            <h3 className="text-base font-semibold text-slate-100">Root Cause Hypotheses</h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Top 3 ranked hypotheses with confidence calibrated strictly to log evidence.
            </p>
          </div>
          <button
            type="button"
            onClick={onInspectLogsTab}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-400 hover:text-blue-300 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <Search className="h-3.5 w-3.5" />
            <span>Inspect Raw Patterns</span>
          </button>
        </div>

        <div className="mt-4 space-y-3">
          {analysis.root_causes.map((rc, idx) => {
            const isOpen = Boolean(expandedCauses[idx]);
            const barColor =
              rc.confidence >= 75
                ? "bg-blue-500"
                : rc.confidence >= 45
                ? "bg-amber-500"
                : "bg-slate-500";

            return (
              <div
                key={`${rc.rank}-${rc.title}`}
                className="rounded-lg border border-slate-800 bg-[#0D1424] overflow-hidden"
              >
                <button
                  type="button"
                  onClick={() => toggleCause(idx)}
                  className="w-full px-4 py-3.5 text-left hover:bg-slate-800/35 transition-colors cursor-pointer"
                >
                  <div className="flex items-start justify-between gap-4">
                    <div className="space-y-1 min-w-0">
                      <div className="flex items-center gap-2 text-xs text-slate-400 font-mono tabular-nums">
                        <span>Rank #{rc.rank}</span>
                        <span aria-hidden="true">·</span>
                        <span>{rc.confidence}% confidence</span>
                      </div>
                      <h4 className="text-sm font-semibold text-slate-100">{rc.title}</h4>
                    </div>
                    <div className="flex items-center gap-3 shrink-0 pt-1">
                      <div className="w-24 h-1.5 rounded-full bg-slate-800 overflow-hidden">
                        <div
                          className={`h-full rounded-full ${barColor}`}
                          style={{ width: `${rc.confidence}%` }}
                        />
                      </div>
                      {isOpen ? (
                        <ChevronDown className="h-4 w-4 text-slate-400" />
                      ) : (
                        <ChevronRight className="h-4 w-4 text-slate-400" />
                      )}
                    </div>
                  </div>
                </button>

                {isOpen && (
                  <div className="px-4 pb-4 pt-3 border-t border-slate-800/70 space-y-3 text-xs">
                    <p className="text-slate-300 leading-relaxed">{rc.hypothesis_summary}</p>

                    <div>
                      <div className="font-medium text-slate-200 mb-1.5">Supporting Log Evidence</div>
                      {rc.supporting_evidence.length > 0 ? (
                        <ul className="space-y-1.5">
                          {rc.supporting_evidence.map((ev, eIdx) => (
                            <li
                              key={eIdx}
                              className="rounded border border-slate-800 bg-[#080D1A] px-3 py-2 font-mono text-[11px] text-slate-300"
                            >
                              {ev}
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="text-slate-500">No direct supporting lines cited.</p>
                      )}
                    </div>

                    {rc.evidence_gaps && (
                      <div className="text-slate-400 leading-relaxed">
                        <span className="font-medium text-slate-300">Evidence gaps: </span>
                        {rc.evidence_gaps}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* D. Recommended Actions & Debugging Checklist */}
      <section className="xl:col-span-5 rounded-xl border border-slate-800 bg-[#111827] p-6 flex flex-col">
        <div className="flex items-center justify-between gap-3 pb-4 border-b border-slate-800">
          <div>
            <h3 className="text-base font-semibold text-slate-100">Debugging Runbook</h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Mark diagnostic checks complete as you triage.
            </p>
          </div>
          <span className="text-xs font-mono text-slate-300 tabular-nums">
            {completedCount}/{analysis.debugging_steps.length} done
          </span>
        </div>

        <div className="mt-4 space-y-2.5 flex-1">
          {analysis.debugging_steps.map((step, idx) => {
            const done = Boolean(checkedSteps[idx]);
            const prioStyle = PRIORITY_STYLES[step.priority] || PRIORITY_STYLES.P1;

            return (
              <div
                key={idx}
                className={`rounded-lg border p-3.5 transition-colors ${
                  done
                    ? "border-slate-800/60 bg-[#0B1120] opacity-70"
                    : "border-slate-800 bg-[#0D1424]"
                }`}
              >
                <div className="flex items-start gap-3">
                  <input
                    id={`debug-step-${idx}`}
                    type="checkbox"
                    checked={done}
                    onChange={() => onToggleStep(idx)}
                    className="mt-1 h-4 w-4 rounded border-slate-600 bg-slate-900 text-blue-500 focus:ring-blue-500 cursor-pointer"
                  />
                  <div className="flex-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`inline-block rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold ${prioStyle}`}
                      >
                        {step.priority}
                      </span>
                      <label
                        htmlFor={`debug-step-${idx}`}
                        className={`text-sm font-medium cursor-pointer ${
                          done ? "line-through text-slate-500" : "text-slate-100"
                        }`}
                      >
                        {step.step}
                      </label>
                    </div>

                    {step.rationale && (
                      <p className="mt-1 text-xs text-slate-400 leading-relaxed">
                        {step.rationale}
                      </p>
                    )}

                    {step.command_or_check && (
                      <div className="mt-2 flex items-center justify-between gap-2 rounded border border-slate-800 bg-[#080D1A] px-2.5 py-1.5">
                        <code className="font-mono text-[11px] text-blue-300 overflow-x-auto whitespace-nowrap">
                          {step.command_or_check}
                        </code>
                        <button
                          type="button"
                          onClick={() => handleCopyCommand(idx, step.command_or_check)}
                          aria-label="Copy check command"
                          className="text-slate-400 hover:text-slate-200 shrink-0 cursor-pointer"
                        >
                          {copiedIdx === idx ? (
                            <Check className="h-3.5 w-3.5 text-emerald-400" />
                          ) : (
                            <Copy className="h-3.5 w-3.5" />
                          )}
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        {/* Corrective Actions */}
        {analysis.corrective_actions.length > 0 && (
          <div className="mt-6 pt-5 border-t border-slate-800">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-100 mb-3">
              <Wrench className="h-4 w-4 text-blue-400" />
              <span>Potential Corrective Actions</span>
            </div>
            <ul className="space-y-2">
              {analysis.corrective_actions.map((action, idx) => (
                <li key={idx} className="text-xs text-slate-300 flex items-start gap-2.5">
                  <span className="font-mono text-slate-500 tabular-nums">{idx + 1}.</span>
                  <span className="leading-relaxed">{action}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>
    </div>
  );
}
