import React, { useRef, useState } from "react";
import { FileText, Loader2, Play, Sparkles, Trash2, Upload } from "lucide-react";
import type { SampleScenario } from "../types/incident";

interface LogInputPanelProps {
  logs: string;
  onLogsChange: (logs: string) => void;
  serviceName: string;
  onServiceNameChange: (name: string) => void;
  samples: SampleScenario[];
  selectedSampleId: string;
  onSelectSample: (sample: SampleScenario) => void;
  onPreprocessOnly: () => void;
  onAnalyze: () => void;
  isPreprocessing: boolean;
  isAnalyzing: boolean;
  onClear: () => void;
}

const COMMON_SERVICES = [
  "order-api",
  "catalog-api",
  "nginx",
  "checkout-backend",
  "billing-worker",
  "payment-gateway",
  "auth-service",
  "inventory-api",
];

const MAX_FILE_BYTES = 2 * 1024 * 1024;

export function LogInputPanel({
  logs,
  onLogsChange,
  serviceName,
  onServiceNameChange,
  samples,
  selectedSampleId,
  onSelectSample,
  onPreprocessOnly,
  onAnalyze,
  isPreprocessing,
  isAnalyzing,
  onClear,
}: LogInputPanelProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [dragActive, setDragActive] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadedFileName, setUploadedFileName] = useState<string | null>(null);

  const lineCount = logs ? logs.split(/\r?\n/).filter((line) => line.trim().length > 0).length : 0;
  const byteSize = new TextEncoder().encode(logs).length;
  const formattedSize =
    byteSize >= 1024 ? `${(byteSize / 1024).toFixed(1)} KB` : `${byteSize} B`;

  const handleFile = async (file: File) => {
    setUploadError(null);
    const lower = file.name.toLowerCase();
    if (!lower.endsWith(".log") && !lower.endsWith(".txt")) {
      setUploadError("Unsupported file format. Upload a .log or .txt file.");
      return;
    }
    if (file.size === 0) {
      setUploadError("Uploaded file is empty.");
      return;
    }
    if (file.size > MAX_FILE_BYTES) {
      setUploadError("File exceeds the 2 MB limit. Trim logs to the incident timeframe.");
      return;
    }
    try {
      const text = await file.text();
      if (!text.trim()) {
        setUploadError("Uploaded file contains only whitespace.");
        return;
      }
      setUploadedFileName(file.name);
      onLogsChange(text);
    } catch {
      setUploadError("Could not read file contents.");
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      void handleFile(file);
    }
    e.target.value = "";
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragActive(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      void handleFile(file);
    }
  };

  const busy = isAnalyzing || isPreprocessing;

  return (
    <section className="rounded-xl border border-slate-800 bg-[#111827] flex flex-col">
      {/* Header row */}
      <div className="flex flex-wrap items-center justify-between gap-4 px-5 py-4 border-b border-slate-800">
        <div>
          <h2 className="text-base font-semibold text-slate-100">Raw Log Input</h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Paste server logs or upload a .log / .txt file. Logs are deduplicated locally in Python before Gemini analysis.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <input
            ref={fileInputRef}
            type="file"
            accept=".log,.txt,text/plain"
            onChange={handleFileChange}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={busy}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800 hover:border-slate-600 transition-colors disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Upload className="h-3.5 w-3.5 text-blue-400" />
            <span>Upload .log / .txt</span>
          </button>

          {logs.trim().length > 0 && (
            <button
              type="button"
              onClick={() => {
                setUploadedFileName(null);
                setUploadError(null);
                onClear();
              }}
              disabled={busy}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-800 text-slate-400 hover:text-slate-200 hover:bg-slate-800/70 transition-colors disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>Clear</span>
            </button>
          )}
        </div>
      </div>

      {/* Controls row: Service name + Sample incident selector */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 px-5 py-4 border-b border-slate-800/80 bg-[#0D1424]">
        <div>
          <label htmlFor="service-input" className="block text-xs font-medium text-slate-300 mb-1.5">
            Service Name
          </label>
          <div className="flex gap-2">
            <input
              id="service-input"
              type="text"
              value={serviceName}
              onChange={(e) => onServiceNameChange(e.target.value)}
              placeholder="e.g., order-api, nginx, billing-worker"
              className="w-full rounded-lg border border-slate-700/80 bg-[#0B1120] px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-blue-500 font-mono"
            />
            <select
              aria-label="Quick select service"
              value={COMMON_SERVICES.includes(serviceName) ? serviceName : ""}
              onChange={(e) => {
                if (e.target.value) onServiceNameChange(e.target.value);
              }}
              className="rounded-lg border border-slate-700/80 bg-[#0B1120] px-2.5 py-2 text-xs text-slate-300 focus:outline-none focus:border-blue-500 cursor-pointer"
            >
              <option value="">Presets</option>
              {COMMON_SERVICES.map((svc) => (
                <option key={svc} value={svc}>
                  {svc}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div>
          <label htmlFor="sample-select" className="block text-xs font-medium text-slate-300 mb-1.5">
            Load Sample Incident
          </label>
          <select
            id="sample-select"
            value={selectedSampleId}
            onChange={(e) => {
              const found = samples.find((s) => s.id === e.target.value);
              if (found) {
                setUploadedFileName(found.file);
                setUploadError(null);
                onSelectSample(found);
              }
            }}
            className="w-full rounded-lg border border-slate-700/80 bg-[#0B1120] px-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-blue-500 cursor-pointer"
          >
            <option value="">Select a demonstration outage scenario...</option>
            {samples.map((s) => (
              <option key={s.id} value={s.id}>
                {s.title} ({s.line_count} lines)
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Log textarea with dropzone */}
      <div
        className={`relative p-5 transition-colors ${
          dragActive ? "bg-blue-500/5" : ""
        }`}
        onDragOver={(e) => {
          e.preventDefault();
          setDragActive(true);
        }}
        onDragLeave={() => setDragActive(false)}
        onDrop={handleDrop}
      >
        {uploadError && (
          <div className="mb-3 rounded-lg border border-red-500/30 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-300">
            {uploadError}
          </div>
        )}

        <textarea
          aria-label="Raw application or server logs"
          value={logs}
          onChange={(e) => {
            setUploadError(null);
            onLogsChange(e.target.value);
          }}
          placeholder={
            "Paste Nginx logs, Python tracebacks, database connection errors, or JSON logs here...\n" +
            "Or drag and drop a .log / .txt file anywhere in this box."
          }
          rows={11}
          spellCheck={false}
          className="w-full rounded-lg border border-slate-800 bg-[#080D1A] p-4 font-mono text-xs leading-relaxed text-slate-200 placeholder:text-slate-600 focus:outline-none focus:border-blue-500/80 resize-y"
        />

        {/* Footer metadata + action bar */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400 font-mono tabular-nums">
            {uploadedFileName && (
              <>
                <span className="inline-flex items-center gap-1 text-slate-300">
                  <FileText className="h-3.5 w-3.5 text-blue-400" />
                  {uploadedFileName}
                </span>
                <span aria-hidden="true">·</span>
              </>
            )}
            <span>{lineCount.toLocaleString()} non-empty lines</span>
            <span aria-hidden="true">·</span>
            <span>{formattedSize}</span>
            <span aria-hidden="true">·</span>
            <span>Max 2.0 MB</span>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={onPreprocessOnly}
              disabled={busy || !logs.trim()}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg border border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800 transition-colors disabled:opacity-45 cursor-pointer whitespace-nowrap shrink-0"
            >
              {isPreprocessing ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-blue-400" />
              ) : (
                <Play className="h-3.5 w-3.5 text-slate-400" />
              )}
              <span>{isPreprocessing ? "Preprocessing..." : "Preview Preprocessing"}</span>
            </button>

            <button
              type="button"
              onClick={onAnalyze}
              disabled={busy || !logs.trim()}
              className="inline-flex items-center gap-2 px-5 py-2 text-xs font-semibold rounded-lg bg-blue-600 text-white hover:bg-blue-500 transition-colors disabled:opacity-45 cursor-pointer whitespace-nowrap shrink-0"
            >
              {isAnalyzing ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Sparkles className="h-3.5 w-3.5" />
              )}
              <span>{isAnalyzing ? "Analyzing Incident..." : "Analyze Incident"}</span>
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
