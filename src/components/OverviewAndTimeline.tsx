import { useState } from "react";
import { ChevronDown, ChevronRight, Clock, Info, Server } from "lucide-react";
import type { IncidentAnalysis, PreprocessingResult } from "../types/incident";
import { SeverityIndicator } from "./SeverityBadge";

interface OverviewAndTimelineProps {
  analysis: IncidentAnalysis;
  preprocessing: PreprocessingResult;
}

const TIMELINE_DOT_COLORS: Record<string, string> = {
  CRITICAL: "bg-red-500 border-red-400",
  HIGH: "bg-orange-500 border-orange-400",
  ERROR: "bg-red-500 border-red-400",
  MEDIUM: "bg-yellow-500 border-yellow-400",
  WARN: "bg-yellow-500 border-yellow-400",
  LOW: "bg-emerald-500 border-emerald-400",
  INFO: "bg-blue-500 border-blue-400",
};

export function OverviewAndTimeline({ analysis, preprocessing }: OverviewAndTimelineProps) {
  const [expandedEvents, setExpandedEvents] = useState<Record<number, boolean>>({ 0: true });

  const toggleEvent = (idx: number) => {
    setExpandedEvents((prev) => ({ ...prev, [idx]: !prev[idx] }));
  };

  return (
    <div className="space-y-6">
      {/* A. Incident Overview */}
      <section className="rounded-xl border border-slate-800 bg-[#111827] p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-2 max-w-3xl">
            <div className="flex flex-wrap items-center gap-3 text-xs text-slate-400">
              <span className="inline-flex items-center gap-1.5 text-slate-200 font-medium">
                <Server className="h-3.5 w-3.5 text-blue-400" />
                {analysis.affected_service}
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">
                {preprocessing.statistics.time_range.start || "N/A"} to{" "}
                {preprocessing.statistics.time_range.end || "N/A"}
              </span>
              {analysis.model_used && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono text-slate-500">{analysis.model_used}</span>
                </>
              )}
            </div>
            <h2 className="text-xl font-semibold text-slate-100 leading-snug">
              {analysis.incident_title}
            </h2>
          </div>

          <SeverityIndicator severity={analysis.overall_severity} />
        </div>

        <p className="mt-4 text-sm leading-relaxed text-slate-300">
          {analysis.incident_summary}
        </p>

        {/* Evidence vs Hypothesis discipline */}
        <div className="mt-5 rounded-lg border border-slate-800 bg-[#0D1424] px-4 py-3 flex items-start gap-3">
          <Info className="h-4 w-4 text-blue-400 mt-0.5 shrink-0" />
          <div className="text-xs leading-relaxed text-slate-300">
            <span className="font-semibold text-slate-200">Evidence Assessment: </span>
            {analysis.evidence_assessment}
          </div>
        </div>
      </section>

      {/* B. Incident Timeline */}
      <section className="rounded-xl border border-slate-800 bg-[#111827] p-6">
        <div className="flex items-center justify-between gap-4 pb-4 border-b border-slate-800">
          <div>
            <h3 className="text-base font-semibold text-slate-100">Incident Timeline</h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Chronological sequence reconstructed from condensed log timestamps. Click an event to inspect observed evidence.
            </p>
          </div>
          <span className="text-xs font-mono text-slate-400 tabular-nums">
            {analysis.timeline.length} events
          </span>
        </div>

        {analysis.timeline.length === 0 ? (
          <p className="py-6 text-sm text-slate-400">
            No chronological events could be reconstructed from the provided timestamps.
          </p>
        ) : (
          <div className="mt-5 relative pl-6 space-y-4 before:content-[''] before:absolute before:left-[7px] before:top-2 before:bottom-2 before:w-px before:bg-slate-800">
            {analysis.timeline.map((event, idx) => {
              const isExpanded = Boolean(expandedEvents[idx]);
              const dotClass =
                TIMELINE_DOT_COLORS[event.severity.toUpperCase()] || TIMELINE_DOT_COLORS.INFO;

              return (
                <div key={`${event.timestamp}-${idx}`} className="relative">
                  <span
                    className={`absolute -left-6 top-3 h-3.5 w-3.5 rounded-full border-2 ${dotClass}`}
                    aria-hidden="true"
                  />

                  <div className="rounded-lg border border-slate-800/90 bg-[#0D1424] overflow-hidden">
                    <button
                      type="button"
                      onClick={() => toggleEvent(idx)}
                      className="w-full px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-left hover:bg-slate-800/35 transition-colors cursor-pointer"
                    >
                      <div className="flex flex-wrap items-center gap-3 min-w-0">
                        <span className="inline-flex items-center gap-1.5 font-mono text-xs text-slate-400 tabular-nums whitespace-nowrap shrink-0">
                          <Clock className="h-3 w-3 text-slate-500" />
                          {event.timestamp || "No timestamp"}
                        </span>
                        <SeverityIndicator severity={event.severity} size="sm" />
                        <span className="text-sm font-medium text-slate-100 truncate">
                          {event.title}
                        </span>
                      </div>
                      {isExpanded ? (
                        <ChevronDown className="h-4 w-4 text-slate-400 shrink-0" />
                      ) : (
                        <ChevronRight className="h-4 w-4 text-slate-400 shrink-0" />
                      )}
                    </button>

                    {isExpanded && (
                      <div className="px-4 pb-3.5 pt-2 border-t border-slate-800/70 space-y-2 text-xs">
                        <p className="text-slate-300 leading-relaxed">{event.detail}</p>
                        {event.observed_evidence && (
                          <div className="rounded border border-slate-800 bg-[#080D1A] px-3 py-2 font-mono text-[11px] text-slate-300 overflow-x-auto">
                            <span className="text-slate-500 select-none">Observed: </span>
                            {event.observed_evidence}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
