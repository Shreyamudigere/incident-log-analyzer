import "dotenv/config";
import express from "express";
import fs from "fs";
import path from "path";
import { spawn } from "child_process";
import { fileURLToPath } from "url";
import { GoogleGenAI, ThinkingLevel, Type } from "@google/genai";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const MAX_LOG_BYTES = 2 * 1024 * 1024; // 2 MB limit
const SAMPLES_DIR = path.resolve(__dirname, "samples");
const GROUND_TRUTH_PATH = path.resolve(SAMPLES_DIR, "ground_truth.json");

interface GroundTruthScenario {
  id: string;
  title: string;
  service: string;
  file: string;
  description: string;
}

interface PreprocessingResult {
  statistics: {
    total_lines: number;
    raw_line_count: number;
    parsed_events: number;
    unique_patterns: number;
    duplicate_occurrences: number;
    malformed_lines: number;
    severity_counts: Record<string, number>;
    service_distribution: Array<{
      service: string;
      total: number;
      errors: number;
      warnings: number;
    }>;
    time_range: { start: string; end: string };
  };
  token_optimization: {
    original_tokens: number;
    condensed_tokens: number;
    reduction_percentage: number;
    original_chars: number;
    condensed_chars: number;
  };
  patterns: Array<{
    cluster_id: string;
    severity: string;
    service: string;
    count: number;
    variant_count: number;
    first_seen: string;
    last_seen: string;
    normalized_signature: string;
    sample_message: string;
    stack_trace: string;
    score: number;
    line_numbers: number[];
    matched_raw_lines: string[];
  }>;
  condensed_summary: Record<string, unknown>;
  condensed_summary_text: string;
}

interface IncidentAnalysis {
  incident_title: string;
  incident_summary: string;
  affected_service: string;
  overall_severity: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
  evidence_assessment: string;
  timeline: Array<{
    timestamp: string;
    severity: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL" | "INFO" | "WARN" | "ERROR";
    title: string;
    detail: string;
    observed_evidence: string;
  }>;
  root_causes: Array<{
    rank: number;
    title: string;
    confidence: number;
    hypothesis_summary: string;
    supporting_evidence: string[];
    evidence_gaps: string;
  }>;
  debugging_steps: Array<{
    step: string;
    priority: "P0" | "P1" | "P2";
    command_or_check: string;
    rationale: string;
  }>;
  corrective_actions: string[];
  model_used?: string;
}

function runPythonScript<T>(scriptRelPath: string, args: string[], stdinPayload: unknown): Promise<T> {
  return new Promise((resolve, reject) => {
    const scriptPath = path.resolve(__dirname, scriptRelPath);
    const child = spawn("python3", [scriptPath, ...args], {
      cwd: __dirname,
      stdio: ["pipe", "pipe", "pipe"],
    });

    let stdout = "";
    let stderr = "";

    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf-8");
    });

    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf-8");
    });

    child.on("error", (err) => {
      reject(new Error(`Failed to start Python processor: ${err.message}`));
    });

    child.on("close", (code) => {
      if (code !== 0) {
        let msg = stderr.trim() || `Python script exited with code ${code}`;
        try {
          const parsedErr = JSON.parse(msg);
          if (parsedErr.error) msg = parsedErr.error;
        } catch {
          // keep raw stderr
        }
        reject(new Error(msg));
        return;
      }
      try {
        resolve(JSON.parse(stdout) as T);
      } catch (err) {
        reject(new Error(`Invalid JSON output from Python script: ${(err as Error).message}`));
      }
    });

    child.stdin.write(JSON.stringify(stdinPayload));
    child.stdin.end();
  });
}

function loadScenarios(): GroundTruthScenario[] {
  const raw = fs.readFileSync(GROUND_TRUTH_PATH, "utf-8");
  const parsed = JSON.parse(raw) as { scenarios: GroundTruthScenario[] };
  return parsed.scenarios || [];
}

function validateAndNormalizeAnalysis(raw: unknown, modelUsed: string): IncidentAnalysis {
  if (!raw || typeof raw !== "object") {
    throw new Error("Gemini response JSON is not an object.");
  }
  const obj = raw as Record<string, unknown>;
  const validSeverities = new Set(["LOW", "MEDIUM", "HIGH", "CRITICAL"]);
  const sevRaw = String(obj.overall_severity || "MEDIUM").toUpperCase();
  const overallSeverity = (validSeverities.has(sevRaw) ? sevRaw : "MEDIUM") as IncidentAnalysis["overall_severity"];

  const timelineRaw = Array.isArray(obj.timeline) ? obj.timeline : [];
  const timeline = timelineRaw.slice(0, 14).map((item) => {
    const ev = (item || {}) as Record<string, unknown>;
    const evSev = String(ev.severity || "INFO").toUpperCase();
    const allowedEvSev = new Set(["LOW", "MEDIUM", "HIGH", "CRITICAL", "INFO", "WARN", "ERROR"]);
    return {
      timestamp: String(ev.timestamp || ""),
      severity: (allowedEvSev.has(evSev) ? evSev : "INFO") as IncidentAnalysis["timeline"][number]["severity"],
      title: String(ev.title || "Log event"),
      detail: String(ev.detail || ""),
      observed_evidence: String(ev.observed_evidence || ""),
    };
  });

  const rcRaw = Array.isArray(obj.root_causes) ? obj.root_causes : [];
  const rootCauses = rcRaw.slice(0, 3).map((item, idx) => {
    const rc = (item || {}) as Record<string, unknown>;
    const confNum = Number(rc.confidence);
    const clampedConf = Number.isFinite(confNum) ? Math.max(0, Math.min(100, Math.round(confNum))) : 50;
    const evList = Array.isArray(rc.supporting_evidence)
      ? rc.supporting_evidence.map((e) => String(e)).filter(Boolean).slice(0, 6)
      : [];
    return {
      rank: idx + 1,
      title: String(rc.title || `Hypothesis ${idx + 1}`),
      confidence: clampedConf,
      hypothesis_summary: String(rc.hypothesis_summary || ""),
      supporting_evidence: evList,
      evidence_gaps: String(rc.evidence_gaps || ""),
    };
  });

  const stepsRaw = Array.isArray(obj.debugging_steps) ? obj.debugging_steps : [];
  const validPriorities = new Set(["P0", "P1", "P2"]);
  const debuggingSteps = stepsRaw.slice(0, 8).map((item) => {
    const st = (item || {}) as Record<string, unknown>;
    const pRaw = String(st.priority || "P1").toUpperCase();
    const priority = (validPriorities.has(pRaw) ? pRaw : pRaw === "HIGH" ? "P0" : pRaw === "LOW" ? "P2" : "P1") as "P0" | "P1" | "P2";
    return {
      step: String(st.step || ""),
      priority,
      command_or_check: String(st.command_or_check || ""),
      rationale: String(st.rationale || ""),
    };
  });

  const actionsRaw = Array.isArray(obj.corrective_actions) ? obj.corrective_actions : [];
  const correctiveActions = actionsRaw.map((a) => String(a)).filter(Boolean).slice(0, 8);

  if (!obj.incident_title || !obj.incident_summary || rootCauses.length === 0) {
    throw new Error("Gemini response JSON is missing required analysis fields.");
  }

  return {
    incident_title: String(obj.incident_title),
    incident_summary: String(obj.incident_summary),
    affected_service: String(obj.affected_service || "unknown-service"),
    overall_severity: overallSeverity,
    evidence_assessment: String(obj.evidence_assessment || "Derived from condensed log patterns."),
    timeline,
    root_causes: rootCauses,
    debugging_steps: debuggingSteps,
    corrective_actions: correctiveActions,
    model_used: modelUsed,
  };
}

const ANALYSIS_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    incident_title: { type: Type.STRING, description: "Concise incident title (<= 10 words)" },
    incident_summary: { type: Type.STRING, description: "2-3 sentence executive summary grounded strictly in log evidence" },
    affected_service: { type: Type.STRING, description: "Primary impacted service name" },
    overall_severity: { type: Type.STRING, description: "Exactly one of: LOW, MEDIUM, HIGH, CRITICAL" },
    evidence_assessment: {
      type: Type.STRING,
      description: "Distinguish observed facts from hypotheses and explicitly state any missing evidence",
    },
    timeline: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          timestamp: { type: Type.STRING },
          severity: { type: Type.STRING, description: "LOW, MEDIUM, HIGH, CRITICAL, INFO, WARN, or ERROR" },
          title: { type: Type.STRING },
          detail: { type: Type.STRING },
          observed_evidence: { type: Type.STRING },
        },
        required: ["timestamp", "severity", "title", "detail", "observed_evidence"],
      },
    },
    root_causes: {
      type: Type.ARRAY,
      description: "Top 3 likely root causes ranked 1 to 3 by confidence",
      items: {
        type: Type.OBJECT,
        properties: {
          rank: { type: Type.INTEGER },
          title: { type: Type.STRING },
          confidence: { type: Type.INTEGER, description: "0 to 100 reflecting evidence strength" },
          hypothesis_summary: { type: Type.STRING },
          supporting_evidence: { type: Type.ARRAY, items: { type: Type.STRING } },
          evidence_gaps: { type: Type.STRING },
        },
        required: ["rank", "title", "confidence", "hypothesis_summary", "supporting_evidence", "evidence_gaps"],
      },
    },
    debugging_steps: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          step: { type: Type.STRING },
          priority: { type: Type.STRING, description: "P0, P1, or P2" },
          command_or_check: { type: Type.STRING },
          rationale: { type: Type.STRING },
        },
        required: ["step", "priority", "command_or_check", "rationale"],
      },
    },
    corrective_actions: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
    },
  },
  required: [
    "incident_title",
    "incident_summary",
    "affected_service",
    "overall_severity",
    "evidence_assessment",
    "timeline",
    "root_causes",
    "debugging_steps",
    "corrective_actions",
  ],
};

const SYSTEM_INSTRUCTION =
  "You are a senior Site Reliability Engineer analyzing condensed incident log summaries. " +
  "Output valid JSON strictly matching the schema. " +
  "Rules: " +
  "1) Never invent facts, timestamps, endpoints, or filenames absent from the condensed summary. " +
  "2) Clearly separate observed log evidence from diagnostic hypotheses. " +
  "3) Confidence scores (0-100) must reflect actual log evidence strength, never overconfidence. " +
  "4) Explicitly mention insufficient evidence in evidence_assessment and evidence_gaps when logs do not conclusively prove a cause. " +
  "5) Keep every field concise to control token usage.";

const DEFAULT_GEMINI_MODEL = "gemini-4-hydrogen";

const MODEL_ALIASES: Record<string, string> = {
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
};

const VALID_GEMINI_MODEL_RE = /^gemini-(?:2\.5|3(?:\.\d+)?|4)-[a-z0-9-]+$/;

function resolveGeminiModel(rawModel?: string): string {
  if (!rawModel || typeof rawModel !== "string") {
    return DEFAULT_GEMINI_MODEL;
  }

  let cleaned = rawModel.trim().replace(/^["']+|["']+$/g, "").trim();
  if (!cleaned) {
    return DEFAULT_GEMINI_MODEL;
  }

  // Normalize resource-style prefixes if provided
  cleaned = cleaned
    .replace(/^projects\/[^/]+\/locations\/[^/]+\/publishers\/google\/models\//i, "")
    .replace(/^publishers\/google\/models\//i, "")
    .replace(/^models\//i, "")
    .trim();

  const lower = cleaned.toLowerCase();
  const aliased = MODEL_ALIASES[lower] || lower;

  if (!VALID_GEMINI_MODEL_RE.test(aliased)) {
    console.warn(`Invalid GEMINI_MODEL configuration detected; defaulting to ${DEFAULT_GEMINI_MODEL}.`);
    return DEFAULT_GEMINI_MODEL;
  }

  return aliased;
}

async function analyzeCondensedWithGemini(condensedSummaryText: string): Promise<IncidentAnalysis> {
  const apiKey = (process.env.GEMINI_API_KEY || "").trim();
  if (!apiKey || apiKey === "MY_GEMINI_API_KEY") {
    const err = new Error(
      "GEMINI_API_KEY is not configured. Add your key in AI Studio Settings > Secrets or .env."
    ) as Error & { statusCode?: number };
    err.statusCode = 503;
    throw err;
  }

  const modelName = resolveGeminiModel(process.env.GEMINI_MODEL);
  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        "User-Agent": "aistudio-build",
      },
    },
  });

  const prompt =
    "Analyze this preprocessed, deduplicated incident log summary and produce the structured root cause analysis JSON.\n\n" +
    `CONDENSED_LOG_SUMMARY:\n${condensedSummaryText}`;

  let lastErr: Error | null = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const response = await ai.models.generateContent({
        model: modelName,
        contents: prompt,
        config: {
          systemInstruction: SYSTEM_INSTRUCTION,
          responseMimeType: "application/json",
          responseSchema: ANALYSIS_SCHEMA,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      });

      const rawText = (response.text ?? "").trim();
      if (!rawText) {
        throw new Error("Gemini returned an empty response.");
      }

      let parsedJson: unknown;
      try {
        parsedJson = JSON.parse(rawText);
      } catch (jsonErr) {
        throw new Error(`Gemini returned invalid JSON: ${(jsonErr as Error).message}`);
      }

      return validateAndNormalizeAnalysis(parsedJson, modelName);
    } catch (err) {
      const e = err as Error & { status?: number; statusCode?: number };
      lastErr = e;
      const msg = (e.message || "").toLowerCase();
      const status = e.status || e.statusCode;

      if ((status === 429 || status === 503 || msg.includes("429") || msg.includes("resource_exhausted") || msg.includes("unavailable")) && attempt < 2) {
        await new Promise((r) => setTimeout(r, 1200 * Math.pow(2, attempt)));
        continue;
      }

      if (msg.includes("api_key_invalid") || msg.includes("permission_denied") || status === 400 || status === 403) {
        e.statusCode = status || 403;
      } else if (status === 429 || msg.includes("resource_exhausted")) {
        e.statusCode = 429;
      } else if (msg.includes("invalid json") || msg.includes("missing required")) {
        e.statusCode = 502;
      }
      throw e;
    }
  }

  throw lastErr || new Error("Gemini request failed.");
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: "3mb" }));

  app.get("/api/health", (_req, res) => {
    const apiKey = (process.env.GEMINI_API_KEY || "").trim();
    res.json({
      status: "ok",
      preprocessor: "python3",
      gemini_configured: Boolean(apiKey && apiKey !== "MY_GEMINI_API_KEY"),
      model: resolveGeminiModel(process.env.GEMINI_MODEL),
    });
  });

  app.get("/api/samples", (_req, res) => {
    try {
      const scenarios = loadScenarios();
      const samples = scenarios.map((sc) => {
        const logPath = path.resolve(SAMPLES_DIR, sc.file);
        const logs = fs.existsSync(logPath) ? fs.readFileSync(logPath, "utf-8") : "";
        return {
          id: sc.id,
          title: sc.title,
          service: sc.service,
          file: sc.file,
          description: sc.description,
          line_count: logs.split(/\r?\n/).filter((l) => l.trim().length > 0).length,
          logs,
        };
      });
      res.json({ samples });
    } catch (err) {
      res.status(500).json({ error: `Failed to load sample scenarios: ${(err as Error).message}` });
    }
  });

  app.post("/api/preprocess", async (req, res) => {
    const { logs, service, max_patterns } = (req.body || {}) as {
      logs?: unknown;
      service?: unknown;
      max_patterns?: unknown;
    };

    if (typeof logs !== "string" || !logs.trim()) {
      res.status(400).json({ error: "Please provide non-empty raw log content." });
      return;
    }
    if (Buffer.byteLength(logs, "utf-8") > MAX_LOG_BYTES) {
      res.status(413).json({ error: "Log payload exceeds the 2 MB safety limit." });
      return;
    }

    try {
      const maxPat = typeof max_patterns === "number" ? Math.max(10, Math.min(15, max_patterns)) : 15;
      const result = await runPythonScript<PreprocessingResult>(
        "backend/log_preprocessor.py",
        ["--max-patterns", String(maxPat)],
        { logs, service: typeof service === "string" ? service.trim() : "" }
      );
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post("/api/analyze", async (req, res) => {
    const { logs, service, max_patterns } = (req.body || {}) as {
      logs?: unknown;
      service?: unknown;
      max_patterns?: unknown;
    };

    if (typeof logs !== "string" || !logs.trim()) {
      res.status(400).json({ error: "Please paste or upload raw logs before analyzing." });
      return;
    }
    if (Buffer.byteLength(logs, "utf-8") > MAX_LOG_BYTES) {
      res.status(413).json({ error: "Log input exceeds the 2 MB limit. Trim the file to the incident window." });
      return;
    }

    let preprocessing: PreprocessingResult;
    try {
      const maxPat = typeof max_patterns === "number" ? Math.max(10, Math.min(15, max_patterns)) : 15;
      preprocessing = await runPythonScript<PreprocessingResult>(
        "backend/log_preprocessor.py",
        ["--max-patterns", String(maxPat)],
        { logs, service: typeof service === "string" ? service.trim() : "" }
      );
    } catch (err) {
      res.status(400).json({ error: `Log preprocessing failed: ${(err as Error).message}` });
      return;
    }

    try {
      const analysis = await analyzeCondensedWithGemini(preprocessing.condensed_summary_text);
      res.json({ preprocessing, analysis });
    } catch (err) {
      const e = err as Error & { statusCode?: number };
      const status = e.statusCode || 500;
      res.status(status).json({
        error: e.message || "Gemini analysis failed.",
        preprocessing,
      });
    }
  });

  app.post("/api/evaluate", async (req, res) => {
    const { scenario_ids, preprocess_only } = (req.body || {}) as {
      scenario_ids?: unknown;
      preprocess_only?: unknown;
    };

    try {
      let scenarios = loadScenarios();
      if (Array.isArray(scenario_ids) && scenario_ids.length > 0) {
        const wanted = new Set(scenario_ids.map(String));
        scenarios = scenarios.filter((s) => wanted.has(s.id));
      }
      if (scenarios.length === 0) {
        res.status(400).json({ error: "No matching sample scenarios selected." });
        return;
      }

      const items: Array<{
        scenario_id: string;
        preprocessing: PreprocessingResult;
        analysis: IncidentAnalysis | null;
        error: string | null;
      }> = [];

      for (const sc of scenarios) {
        const logPath = path.resolve(SAMPLES_DIR, sc.file);
        const rawLogs = fs.readFileSync(logPath, "utf-8");
        const prep = await runPythonScript<PreprocessingResult>(
          "backend/log_preprocessor.py",
          ["--max-patterns", "15"],
          { logs: rawLogs, service: sc.service }
        );

        if (preprocess_only === true) {
          items.push({ scenario_id: sc.id, preprocessing: prep, analysis: null, error: null });
          continue;
        }

        try {
          const analysis = await analyzeCondensedWithGemini(prep.condensed_summary_text);
          items.push({ scenario_id: sc.id, preprocessing: prep, analysis, error: null });
        } catch (err) {
          items.push({
            scenario_id: sc.id,
            preprocessing: prep,
            analysis: null,
            error: (err as Error).message,
          });
        }
      }

      const summary = await runPythonScript<Record<string, unknown>>(
        "backend/evaluator.py",
        ["--score-stdin"],
        { items }
      );
      res.json(summary);
    } catch (err) {
      res.status(500).json({ error: `Evaluation failed: ${(err as Error).message}` });
    }
  });

  if (process.env.NODE_ENV !== "production") {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, "dist");
    app.use(express.static(distDir));
    app.get("*", (_req, res) => {
      res.sendFile(path.resolve(distDir, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Incident Log Analyzer server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
