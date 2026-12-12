# Incident Log Analyzer for On-Call Engineers

An AI-powered incident diagnostics workspace that parses, deduplicates, and clusters raw server/application logs locally in Python before sending a compact, token-optimized summary to Gemini for structured root-cause analysis.

## Architecture

- **Frontend (`src/`)**: React, TypeScript, Tailwind CSS, Recharts, Lucide Icons.
- **Python Log Preprocessing Engine (`backend/log_preprocessor.py`)**:
  - Multi-format parser (Nginx access/error, ISO8601, syslog, JSON logs, Python tracebacks, unstructured lines).
  - Parameter normalization and deduplication with first/last timestamps.
  - Similarity-based error clustering and severity/frequency/recency/context ranking (top 10–15 patterns).
  - Token optimization (~60%–87% reduction) so raw logs are kept locally and never sent in full to Gemini.
- **Backend API**:
  - **Full-stack Node/Express + Python Bridge (`server.ts`)**: Runs on port `3000`, invokes `python3 backend/log_preprocessor.py` and `backend/evaluator.py`, calls Gemini server-side via `@google/genai`, and serves the Vite React app.
  - **Standalone Python FastAPI Backend (`backend/main.py`)**: Complete FastAPI + `google-genai` implementation (`backend/gemini_analyzer.py`) exposing identical `/api/*` endpoints on port `8000`.
- **Samples & Evaluation (`samples/`, `backend/evaluator.py`, `evaluate.py`)**:
  - 5 realistic outage log files and separately stored ground truth (`samples/ground_truth.json`).

---

## 1. Obtaining & Configuring a Gemini API Key

1. Visit [Google AI Studio API Keys](https://aistudio.google.com/apikey) and create an API key.
2. Copy `.env.example` to `.env` (or configure `GEMINI_API_KEY` in AI Studio **Settings > Secrets**):
   ```bash
   cp .env.example .env
   ```
3. Set your key in `.env`:
   ```env
   GEMINI_API_KEY="your_actual_gemini_api_key"
   GEMINI_MODEL="gemini-4-hydrogen"
   ```
   > **Security Note:** Never prefix `GEMINI_API_KEY` with `VITE_` or place it in frontend code. All Gemini calls execute exclusively on the backend.

---

## 2. Installing Dependencies

### Node / Frontend + Full-Stack Server
```bash
npm install
```

### Python / FastAPI Backend (for standalone FastAPI execution)
Python 3.11+ is required. The preprocessing engine (`backend/log_preprocessor.py`) uses only the Python standard library. To run the standalone FastAPI server:
```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
```

---

## 3. Running Locally

### Option A: Integrated Full-Stack Server (Port 3000, Recommended)
Starts Express + Vite + Python preprocessing engine on `http://localhost:3000`:
```bash
npm run dev
```

### Option B: Standalone FastAPI Backend + Vite Frontend
Start the FastAPI backend on port `8000`:
```bash
uvicorn backend.main:app --reload --port 8000
```
In a second terminal, start Vite (and configure a dev proxy if running separately) or use `vite.config.ts` proxy to `http://localhost:8000`.

---

## 4. Running Sample Incidents

1. Open the app at `http://localhost:3000`.
2. In **Incident Triage**, select any scenario from **Load Sample Incident** (or click a quick-load card):
   - `01_db_connection_pool_exhaustion.log`
   - `02_slow_db_queries_after_deploy.log`
   - `03_nginx_upstream_failure.log`
   - `04_python_application_exception.log`
   - `05_network_api_failures.log`
3. Click **Preview Preprocessing** to inspect token reduction, severity/service charts, and raw log lines without calling Gemini, or click **Analyze Incident** for full structured root-cause analysis.

---

## 5. Evaluating Root Cause Accuracy & Token Reduction

### Via UI
Open the **Evaluation** tab:
- **Run Local Preprocessing Benchmark**: Measures token reduction and pattern compression across all 5 scenarios without calling Gemini.
- **Run Full Gemini Evaluation**: Executes real preprocessing + Gemini analysis on the selected scenarios and compares predicted root causes, severity, service, and chronological milestones against `samples/ground_truth.json`.

### Via CLI
```bash
# Local preprocessing benchmark only (no API calls):
python3 evaluate.py --preprocess-only

# Full live Gemini evaluation against ground_truth.json:
python3 evaluate.py
```

---

## 6. Production Build & Deployment

1. Build the frontend bundle:
   ```bash
   npm run build
   ```
2. Set `NODE_ENV=production` and `GEMINI_API_KEY` in your hosting environment.
3. Start the production server:
   ```bash
   npm start
   ```
   (`npm start` runs `node server.ts` on port `3000`, serving `dist/` and all `/api/*` endpoints.)
