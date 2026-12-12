import { useEffect, useState } from "react";
import { AlertCircle, CheckCircle2, FileSearch, Layers, Sparkles } from "lucide-react";
import { EvaluationPanel } from "./components/EvaluationPanel";
import { LogInputPanel } from "./components/LogInputPanel";
import { OverviewAndTimeline } from "./components/OverviewAndTimeline";
import { RootCauseAndActions } from "./components/RootCauseAndActions";
import { StatsAndOptimization } from "./components/StatsAndOptimization";
import type {
  EvaluationSummary,
  IncidentAnalysis,
  PreprocessingResult,
  SampleScenario,
} from "./types/incident";

type ActiveTab = "analyze" | "telemetry" | "evaluate";

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>("analyze");
  const [samples, setSamples] = useState<SampleScenario[]>([]);
  const [selectedSampleId, setSelectedSampleId] = useState<string>("");
  const [logs, setLogs] = useState<string>("");
  const [serviceName, setServiceName] = useState<string>("");

  const [preprocessing, setPreprocessing] = useState<PreprocessingResult | null>(null);
  const [analysis, setAnalysis] = useState<IncidentAnalysis | null>(null);
  const [checkedSteps, setCheckedSteps] = useState<Record<number, boolean>>({});

  const [isPreprocessing, setIsPreprocessing] = useState(false);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [evaluation, setEvaluation] = useState<EvaluationSummary | null>(null);
  const [isEvaluating, setIsEvaluating] = useState(false);
  const [evalError, setEvalError] = useState<string | null>(null);

  useEffect(() => {
    let mounted = true;
    fetch("/api/samples")
      .then((res) => {
        if (!res.ok) throw new Error("Failed to load sample incident logs.");
        return res.json();
      })
      .then((data: { samples?: SampleScenario[] }) => {
        if (mounted && Array.isArray(data.samples)) {
          setSamples(data.samples);
        }
      })
      .catch((err) => {
        if (mounted) {
          setErrorMessage((err as Error).message);
        }
      });
    return () => {
      mounted = false;
    };
  }, []);

  const handleSelectSample = (sample: SampleScenario) => {
    setSelectedSampleId(sample.id);
    setLogs(sample.logs);
    setServiceName(sample.service);
    setErrorMessage(null);
    setPreprocessing(null);
    setAnalysis(null);
    setCheckedSteps({});
  };

  const handleClear = () => {
    setSelectedSampleId("");
    setLogs("");
    setServiceName("");
    setPreprocessing(null);
    setAnalysis(null);
    setCheckedSteps({});
    setErrorMessage(null);
  };

  const handlePreprocessOnly = async () => {
    if (!logs.trim()) return;
    setIsPreprocessing(true);
    setErrorMessage(null);

    try {
      const res = await fetch("/api/preprocess", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ logs, service: serviceName }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Preprocessing failed.");
      }
      setPreprocessing(data as PreprocessingResult);
      setActiveTab("telemetry");
    } catch (err) {
      setErrorMessage((err as Error).message);
    } finally {
      setIsPreprocessing(false);
    }
  };

  const handleAnalyze = async () => {
    if (!logs.trim()) {
      setErrorMessage("Paste raw logs or select a sample incident before analyzing.");
      return;
    }
    setIsAnalyzing(true);
    setErrorMessage(null);
    setCheckedSteps({});

    try {
      const res = await fetch("/api/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ logs, service: serviceName }),
      });
      const data = await res.json();
      if (data.preprocessing) {
        setPreprocessing(data.preprocessing as PreprocessingResult);
      }
      if (!res.ok) {
        throw new Error(data.error || "Incident analysis failed.");
      }
      setAnalysis(data.analysis as IncidentAnalysis);
      setActiveTab("analyze");
    } catch (err) {
      setErrorMessage((err as Error).message);
    } finally {
      setIsAnalyzing(false);
    }
  };

  const handleHeaderAction = () => {
    if (logs.trim()) {
      void handleAnalyze();
    } else if (samples.length > 0) {
      handleSelectSample(samples[0]);
      setActiveTab("analyze");
    }
  };

  const handleToggleStep = (index: number) => {
    setCheckedSteps((prev) => ({ ...prev, [index]: !prev[index] }));
  };

  const handleRunEvaluation = async (scenarioIds: string[], preprocessOnly: boolean) => {
    setIsEvaluating(true);
    setEvalError(null);
    try {
      const res = await fetch("/api/evaluate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scenario_ids: scenarioIds, preprocess_only: preprocessOnly }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Evaluation run failed.");
      }
      setEvaluation(data as EvaluationSummary);
    } catch (err) {
      setEvalError((err as Error).message);
    } finally {
      setIsEvaluating(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#0B1120] text-slate-100 flex flex-col">
      {/* Three-zone Top Bar */}
      <header className="sticky top-0 z-30 border-b border-slate-800/90 bg-[#0B1120]/95 backdrop-blur">
        <div className="max-w-[1400px] mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-8">
          <button
            type="button"
            onClick={() => setActiveTab("analyze")}
            className="text-base sm:text-lg font-bold tracking-tight text-slate-100 whitespace-nowrap shrink-0 cursor-pointer"
          >
            Incident Log Analyzer
          </button>

          <nav className="flex items-center gap-5 sm:gap-7 text-xs sm:text-sm font-medium overflow-x-auto">
            <button
              type="button"
              onClick={() => setActiveTab("analyze")}
              className={`py-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer border-b-2 ${
                activeTab === "analyze"
                  ? "text-slate-100 border-blue-500"
                  : "text-slate-400 border-transparent hover:text-slate-200"
              }`}
            >
              Incident Triage
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("telemetry")}
              className={`py-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer border-b-2 ${
                activeTab === "telemetry"
                  ? "text-slate-100 border-blue-500"
                  : "text-slate-400 border-transparent hover:text-slate-200"
              }`}
            >
              Patterns & Tokens
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("evaluate")}
              className={`py-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer border-b-2 ${
                activeTab === "evaluate"
                  ? "text-slate-100 border-blue-500"
                  : "text-slate-400 border-transparent hover:text-slate-200"
              }`}
            >
              Evaluation
            </button>
          </nav>

          <div className="shrink-0 hidden sm:block">
            <button
              type="button"
              onClick={handleHeaderAction}
              disabled={isAnalyzing}
              className="px-4 py-2 text-xs font-semibold rounded-lg bg-blue-600 text-white hover:bg-blue-500 transition-colors disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              {isAnalyzing ? "Analyzing..." : logs.trim() ? "Analyze Incident" : "Load Sample"}
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-[1400px] w-full mx-auto px-4 sm:px-6 py-6 space-y-6">
        {errorMessage && (
          <div
            role="alert"
            className="rounded-xl border border-red-500/35 bg-red-500/10 px-4 py-3.5 flex items-start justify-between gap-4 text-xs text-red-200"
          >
            <div className="flex items-start gap-2.5">
              <AlertCircle className="h-4 w-4 text-red-400 mt-0.5 shrink-0" />
              <div>
                <span className="font-semibold text-red-300">Analysis Error: </span>
                {errorMessage}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setErrorMessage(null)}
              className="text-red-300 hover:text-red-100 font-medium cursor-pointer shrink-0"
            >
              Dismiss
            </button>
          </div>
        )}

        {activeTab === "analyze" && (
          <>
            <LogInputPanel
              logs={logs}
              onLogsChange={setLogs}
              serviceName={serviceName}
              onServiceNameChange={setServiceName}
              samples={samples}
              selectedSampleId={selectedSampleId}
              onSelectSample={handleSelectSample}
              onPreprocessOnly={handlePreprocessOnly}
              onAnalyze={handleAnalyze}
              isPreprocessing={isPreprocessing}
              isAnalyzing={isAnalyzing}
              onClear={handleClear}
            />

            {/* Loading state */}
            {isAnalyzing && (
              <section className="rounded-xl border border-slate-800 bg-[#111827] p-6 space-y-4">
                <div className="flex items-center gap-3 text-sm font-medium text-slate-200">
                  <Sparkles className="h-4 w-4 text-blue-400 animate-pulse" />
                  <span>
                    Deduplicating logs in Python and running structured root-cause analysis with Gemini...
                  </span>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div className="h-24 rounded-lg bg-slate-800/50 animate-pulse" />
                  <div className="h-24 rounded-lg bg-slate-800/50 animate-pulse" />
                  <div className="h-24 rounded-lg bg-slate-800/50 animate-pulse" />
                </div>
              </section>
            )}

            {/* Populated analysis results */}
            {!isAnalyzing && analysis && preprocessing && (
              <div className="space-y-6">
                {/* Compact compression confirmation banner */}
                <div className="rounded-xl border border-blue-500/25 bg-blue-500/5 px-5 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
                  <div className="flex items-center gap-2 text-slate-200">
                    <CheckCircle2 className="h-4 w-4 text-blue-400 shrink-0" />
                    <span>
                      Python preprocessing compressed{" "}
                      <span className="font-mono font-semibold tabular-nums">
                        {preprocessing.statistics.total_lines.toLocaleString()}
                      </span>{" "}
                      log lines into{" "}
                      <span className="font-mono font-semibold tabular-nums">
                        {preprocessing.patterns.length}
                      </span>{" "}
                      ranked patterns (
                      <span className="font-mono font-semibold text-blue-400 tabular-nums">
                        {preprocessing.token_optimization.reduction_percentage}%
                      </span>{" "}
                      token reduction:{" "}
                      <span className="font-mono tabular-nums">
                        {preprocessing.token_optimization.original_tokens.toLocaleString()} →{" "}
                        {preprocessing.token_optimization.condensed_tokens.toLocaleString()}
                      </span>{" "}
                      tokens).
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveTab("telemetry")}
                    className="text-blue-400 hover:text-blue-300 font-medium cursor-pointer whitespace-nowrap"
                  >
                    View Charts & Raw Lines →
                  </button>
                </div>

                <OverviewAndTimeline analysis={analysis} preprocessing={preprocessing} />

                <RootCauseAndActions
                  analysis={analysis}
                  checkedSteps={checkedSteps}
                  onToggleStep={handleToggleStep}
                  onInspectLogsTab={() => setActiveTab("telemetry")}
                />
              </div>
            )}

            {/* Empty state before analysis */}
            {!isAnalyzing && !analysis && (
              <section className="rounded-xl border border-slate-800 bg-[#111827] p-8">
                <div className="max-w-3xl">
                  <div className="flex items-center gap-2.5 text-sm font-semibold text-slate-200">
                    <FileSearch className="h-4 w-4 text-blue-400" />
                    <span>Ready to Diagnose Incident Logs</span>
                  </div>
                  <p className="mt-2 text-sm text-slate-400 leading-relaxed">
                    Raw logs are never sent directly to the LLM. The Python preprocessing engine parses Nginx, Python tracebacks, database pool errors, and JSON logs locally, deduplicates repeats, clusters recurring failures, and sends only the top ranked patterns to Gemini.
                  </p>

                  {samples.length > 0 && (
                    <div className="mt-6">
                      <div className="text-xs font-medium text-slate-300 mb-3">
                        Quick-load a realistic outage scenario:
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                        {samples.map((sample) => (
                          <button
                            key={sample.id}
                            type="button"
                            onClick={() => handleSelectSample(sample)}
                            className="rounded-lg border border-slate-800 bg-[#0D1424] p-3.5 text-left hover:border-blue-500/40 hover:bg-slate-800/40 transition-colors cursor-pointer"
                          >
                            <div className="text-xs font-semibold text-slate-100">
                              {sample.title}
                            </div>
                            <div className="mt-1 text-[11px] font-mono text-slate-400 tabular-nums">
                              {sample.service} · {sample.line_count} lines
                            </div>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </section>
            )}
          </>
        )}

        {activeTab === "telemetry" && (
          <>
            {preprocessing ? (
              <StatsAndOptimization preprocessing={preprocessing} />
            ) : (
              <section className="rounded-xl border border-slate-800 bg-[#111827] p-8">
                <div className="flex items-center gap-2.5 text-sm font-semibold text-slate-200">
                  <Layers className="h-4 w-4 text-blue-400" />
                  <span>No Preprocessing Data Yet</span>
                </div>
                <p className="mt-2 text-sm text-slate-400 max-w-2xl">
                  Paste or load an incident log on the Incident Triage tab and click Preview Preprocessing or Analyze Incident to inspect deduplicated patterns, token savings, and original raw log lines.
                </p>
                <button
                  type="button"
                  onClick={() => setActiveTab("analyze")}
                  className="mt-4 px-4 py-2 text-xs font-semibold rounded-lg bg-blue-600 text-white hover:bg-blue-500 transition-colors cursor-pointer"
                >
                  Go to Log Input
                </button>
              </section>
            )}
          </>
        )}

        {activeTab === "evaluate" && (
          <EvaluationPanel
            samples={samples}
            evaluation={evaluation}
            onRunEvaluation={handleRunEvaluation}
            isEvaluating={isEvaluating}
            evalError={evalError}
          />
        )}
      </main>
    </div>
  );
}
