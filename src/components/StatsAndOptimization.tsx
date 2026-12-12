import { useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { ChevronDown, ChevronRight, Code2, Terminal } from "lucide-react";
import type { LogPattern, PreprocessingResult } from "../types/incident";
import { SeverityIndicator } from "./SeverityBadge";

interface StatsAndOptimizationProps {
  preprocessing: PreprocessingResult;
}

const SEVERITY_COLORS: Record<string, string> = {
  CRITICAL: "#ef4444",
  ERROR: "#f97316",
  WARN: "#eab308",
  INFO: "#3b82f6",
  DEBUG: "#64748b",
};

export function StatsAndOptimization({ preprocessing }: StatsAndOptimizationProps) {
  const { statistics, token_optimization, patterns, condensed_summary_text } = preprocessing;
  const [selectedPatternId, setSelectedPatternId] = useState<string>(
    patterns[0]?.cluster_id || ""
  );
  const [showCondensedPayload, setShowCondensedPayload] = useState(false);

  const severityChartData = Object.entries(statistics.severity_counts)
    .filter(([, count]) => count > 0)
    .map(([name, count]) => ({
      name,
      count,
      fill: SEVERITY_COLORS[name] || "#3b82f6",
    }));

  const serviceChartData = statistics.service_distribution.slice(0, 6).map((s) => ({
    service: s.service,
    Errors: s.errors,
    Warnings: s.warnings,
    Info: Math.max(0, s.total - s.errors - s.warnings),
  }));

  const tokenComparisonData = [
    {
      stage: "Raw Logs",
      tokens: token_optimization.original_tokens,
      fill: "#475569",
    },
    {
      stage: "Condensed Summary",
      tokens: token_optimization.condensed_tokens,
      fill: "#3b82f6",
    },
  ];

  const activePattern: LogPattern | undefined =
    patterns.find((p) => p.cluster_id === selectedPatternId) || patterns[0];

  return (
    <div className="space-y-6">
      {/* E. Log Statistics KPI Strip */}
      <section className="grid grid-cols-2 lg:grid-cols-5 gap-4">
        <div className="rounded-xl border border-slate-800 bg-[#111827] p-4">
          <div className="text-xs text-slate-400">Total Log Lines</div>
          <div className="mt-1.5 text-2xl font-semibold font-mono text-slate-100 tabular-nums">
            {statistics.total_lines.toLocaleString()}
          </div>
          <div className="mt-1 text-[11px] text-slate-500 font-mono tabular-nums">
            {statistics.parsed_events} parsed events
          </div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-[#111827] p-4">
          <div className="text-xs text-slate-400">Unique Patterns</div>
          <div className="mt-1.5 text-2xl font-semibold font-mono text-slate-100 tabular-nums">
            {statistics.unique_patterns.toLocaleString()}
          </div>
          <div className="mt-1 text-[11px] text-slate-500 font-mono tabular-nums">
            Top {patterns.length} ranked
          </div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-[#111827] p-4">
          <div className="text-xs text-slate-400">Duplicate Occurrences</div>
          <div className="mt-1.5 text-2xl font-semibold font-mono text-slate-100 tabular-nums">
            {statistics.duplicate_occurrences.toLocaleString()}
          </div>
          <div className="mt-1 text-[11px] text-slate-500 font-mono tabular-nums">
            Deduplicated locally
          </div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-[#111827] p-4">
          <div className="text-xs text-slate-400">Original Tokens (Est.)</div>
          <div className="mt-1.5 text-2xl font-semibold font-mono text-slate-100 tabular-nums">
            {token_optimization.original_tokens.toLocaleString()}
          </div>
          <div className="mt-1 text-[11px] text-slate-500 font-mono tabular-nums">
            Kept off Gemini API
          </div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-[#111827] p-4">
          <div className="text-xs text-slate-400">Token Reduction</div>
          <div className="mt-1.5 text-2xl font-semibold font-mono text-blue-400 tabular-nums">
            {token_optimization.reduction_percentage}%
          </div>
          <div className="mt-1 text-[11px] text-slate-400 font-mono tabular-nums">
            {token_optimization.condensed_tokens.toLocaleString()} condensed tokens
          </div>
        </div>
      </section>

      {/* F. Charts: Severity, Service Distribution, Token Optimization */}
      <section className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="rounded-xl border border-slate-800 bg-[#111827] p-5">
          <h3 className="text-sm font-semibold text-slate-100">Error Counts by Severity</h3>
          <p className="text-xs text-slate-400 mt-0.5 mb-4">
            Distribution across parsed log events
          </p>
          <div className="h-52">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={severityChartData} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" vertical={false} />
                <XAxis dataKey="name" tick={{ fill: "#94a3b8", fontSize: 11 }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fill: "#94a3b8", fontSize: 11 }} axisLine={false} tickLine={false} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: "#0f172a",
                    borderColor: "#334155",
                    borderRadius: "8px",
                    fontSize: "12px",
                    color: "#f1f5f9",
                  }}
                />
                <Bar dataKey="count" radius={[4, 4, 0, 0]}>
                  {severityChartData.map((entry, idx) => (
                    <Cell key={idx} fill={entry.fill} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-[#111827] p-5">
          <h3 className="text-sm font-semibold text-slate-100">Service-Wise Distribution</h3>
          <p className="text-xs text-slate-400 mt-0.5 mb-4">
            Errors, warnings, and info events per service
          </p>
          <div className="h-52">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={serviceChartData} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" vertical={false} />
                <XAxis dataKey="service" tick={{ fill: "#94a3b8", fontSize: 11 }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fill: "#94a3b8", fontSize: 11 }} axisLine={false} tickLine={false} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: "#0f172a",
                    borderColor: "#334155",
                    borderRadius: "8px",
                    fontSize: "12px",
                    color: "#f1f5f9",
                  }}
                />
                <Bar dataKey="Errors" stackId="a" fill="#ef4444" />
                <Bar dataKey="Warnings" stackId="a" fill="#eab308" />
                <Bar dataKey="Info" stackId="a" fill="#3b82f6" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-[#111827] p-5">
          <h3 className="text-sm font-semibold text-slate-100">Token Optimization</h3>
          <p className="text-xs text-slate-400 mt-0.5 mb-4">
            Estimated tokens before vs. after Python preprocessing
          </p>
          <div className="h-52">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={tokenComparisonData} layout="vertical" margin={{ top: 8, right: 16, left: 24, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" horizontal={false} />
                <XAxis type="number" tick={{ fill: "#94a3b8", fontSize: 11 }} axisLine={false} tickLine={false} />
                <YAxis
                  type="category"
                  dataKey="stage"
                  width={110}
                  tick={{ fill: "#cbd5e1", fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: "#0f172a",
                    borderColor: "#334155",
                    borderRadius: "8px",
                    fontSize: "12px",
                    color: "#f1f5f9",
                  }}
                />
                <Bar dataKey="tokens" radius={[0, 4, 4, 0]}>
                  {tokenComparisonData.map((entry, idx) => (
                    <Cell key={idx} fill={entry.fill} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </section>

      {/* Condensed Payload Transparency Drawer */}
      <section className="rounded-xl border border-slate-800 bg-[#111827] overflow-hidden">
        <button
          type="button"
          onClick={() => setShowCondensedPayload((prev) => !prev)}
          className="w-full px-5 py-3.5 flex items-center justify-between text-left hover:bg-slate-800/30 transition-colors cursor-pointer"
        >
          <div className="flex items-center gap-2.5 text-xs font-medium text-slate-200">
            <Code2 className="h-4 w-4 text-blue-400" />
            <span>View Exact Condensed Payload Sent to Gemini</span>
            <span className="text-slate-500 font-mono tabular-nums">
              ({token_optimization.condensed_tokens.toLocaleString()} tokens ·{" "}
              {token_optimization.condensed_chars.toLocaleString()} chars)
            </span>
          </div>
          {showCondensedPayload ? (
            <ChevronDown className="h-4 w-4 text-slate-400" />
          ) : (
            <ChevronRight className="h-4 w-4 text-slate-400" />
          )}
        </button>

        {showCondensedPayload && (
          <div className="px-5 pb-5 pt-2 border-t border-slate-800">
            <pre className="rounded-lg border border-slate-800 bg-[#080D1A] p-4 font-mono text-[11px] leading-relaxed text-slate-300 overflow-x-auto max-h-72 whitespace-pre-wrap">
              {condensed_summary_text}
            </pre>
          </div>
        )}
      </section>

      {/* Ranked Pattern Table + Local Original Log Inspector */}
      <section className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        <div className="xl:col-span-7 rounded-xl border border-slate-800 bg-[#111827] overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-800">
            <h3 className="text-base font-semibold text-slate-100">
              Top Ranked Error Patterns ({patterns.length})
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Select any pattern row to inspect original raw log lines and stack traces stored locally.
            </p>
          </div>

          <div className="divide-y divide-slate-800/80 max-h-[520px] overflow-y-auto">
            {patterns.map((pat) => {
              const isSelected = activePattern?.cluster_id === pat.cluster_id;
              return (
                <button
                  key={pat.cluster_id}
                  type="button"
                  onClick={() => setSelectedPatternId(pat.cluster_id)}
                  className={`w-full px-5 py-3.5 text-left transition-colors cursor-pointer ${
                    isSelected ? "bg-blue-500/10" : "hover:bg-slate-800/35"
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                    <div className="flex items-center gap-2.5">
                      <SeverityIndicator severity={pat.severity} size="sm" />
                      <span className="text-xs font-medium text-slate-200">{pat.service}</span>
                    </div>
                    <div className="flex items-center gap-2 text-xs font-mono text-slate-400 tabular-nums">
                      <span>{pat.count}x</span>
                      <span aria-hidden="true">·</span>
                      <span>score {pat.score}</span>
                    </div>
                  </div>
                  <div className="font-mono text-xs text-slate-300 line-clamp-2">
                    {pat.normalized_signature}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Original Log Inspector */}
        <div className="xl:col-span-5 rounded-xl border border-slate-800 bg-[#111827] flex flex-col">
          <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Terminal className="h-4 w-4 text-blue-400" />
              <h3 className="text-base font-semibold text-slate-100">Original Log Inspector</h3>
            </div>
            {activePattern && (
              <span className="text-xs font-mono text-slate-400 tabular-nums">
                {activePattern.count} occurrences
              </span>
            )}
          </div>

          {activePattern ? (
            <div className="p-5 space-y-4 overflow-y-auto max-h-[520px]">
              <div className="grid grid-cols-2 gap-3 text-xs">
                <div className="rounded-lg border border-slate-800 bg-[#0D1424] p-3">
                  <div className="text-slate-500">First Seen</div>
                  <div className="mt-1 font-mono text-slate-200 tabular-nums truncate">
                    {activePattern.first_seen || "Unknown"}
                  </div>
                </div>
                <div className="rounded-lg border border-slate-800 bg-[#0D1424] p-3">
                  <div className="text-slate-500">Last Seen</div>
                  <div className="mt-1 font-mono text-slate-200 tabular-nums truncate">
                    {activePattern.last_seen || "Unknown"}
                  </div>
                </div>
              </div>

              <div>
                <div className="text-xs font-medium text-slate-300 mb-1.5">
                  Matching Raw Lines (Line #s: {activePattern.line_numbers.slice(0, 12).join(", ")}
                  {activePattern.line_numbers.length > 12 ? ", ..." : ""})
                </div>
                <div className="space-y-2">
                  {activePattern.matched_raw_lines.slice(0, 10).map((line, i) => (
                    <pre
                      key={i}
                      className="rounded border border-slate-800 bg-[#080D1A] p-2.5 font-mono text-[11px] leading-relaxed text-slate-300 overflow-x-auto whitespace-pre-wrap break-all"
                    >
                      {line}
                    </pre>
                  ))}
                </div>
              </div>

              {activePattern.stack_trace && (
                <div>
                  <div className="text-xs font-medium text-slate-300 mb-1.5">
                    Captured Stack Trace
                  </div>
                  <pre className="rounded border border-red-500/20 bg-[#080D1A] p-3 font-mono text-[11px] leading-relaxed text-red-200 overflow-x-auto">
                    {activePattern.stack_trace}
                  </pre>
                </div>
              )}
            </div>
          ) : (
            <div className="p-6 text-sm text-slate-400">
              Select a pattern to inspect its original log lines.
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
