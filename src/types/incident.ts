export type SeverityLevel = "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";

export interface SampleScenario {
  id: string;
  title: string;
  service: string;
  file: string;
  description: string;
  line_count: number;
  logs: string;
}

export interface LogPattern {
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
}

export interface ServiceStat {
  service: string;
  total: number;
  errors: number;
  warnings: number;
}

export interface PreprocessingResult {
  statistics: {
    total_lines: number;
    raw_line_count: number;
    parsed_events: number;
    unique_patterns: number;
    duplicate_occurrences: number;
    malformed_lines: number;
    severity_counts: Record<string, number>;
    service_distribution: ServiceStat[];
    time_range: { start: string; end: string };
  };
  token_optimization: {
    original_tokens: number;
    condensed_tokens: number;
    reduction_percentage: number;
    original_chars: number;
    condensed_chars: number;
  };
  patterns: LogPattern[];
  condensed_summary: Record<string, unknown>;
  condensed_summary_text: string;
}

export interface TimelineEvent {
  timestamp: string;
  severity: string;
  title: string;
  detail: string;
  observed_evidence: string;
}

export interface RootCauseHypothesis {
  rank: number;
  title: string;
  confidence: number;
  hypothesis_summary: string;
  supporting_evidence: string[];
  evidence_gaps: string;
}

export interface DebuggingStep {
  step: string;
  priority: "P0" | "P1" | "P2";
  command_or_check: string;
  rationale: string;
}

export interface IncidentAnalysis {
  incident_title: string;
  incident_summary: string;
  affected_service: string;
  overall_severity: SeverityLevel;
  evidence_assessment: string;
  timeline: TimelineEvent[];
  root_causes: RootCauseHypothesis[];
  debugging_steps: DebuggingStep[];
  corrective_actions: string[];
  model_used?: string;
}

export interface ScenarioEvaluationResult {
  scenario_id: string;
  title: string;
  status: "measured" | "unrun" | "error";
  error: string | null;
  root_cause_matched: boolean;
  root_cause_rank: number | null;
  keyword_recall: number;
  matched_keywords: string[];
  missing_keywords: string[];
  timeline_correctness: number | null;
  chronological_order?: boolean;
  matched_milestones: string[];
  severity_match: boolean;
  predicted_severity: string | null;
  expected_severity: string;
  service_match: boolean;
  predicted_service: string | null;
  expected_service: string;
  predicted_primary_root_cause: string | null;
  expected_root_cause: string;
  original_tokens: number;
  condensed_tokens: number;
  token_reduction_pct: number;
}

export interface EvaluationSummary {
  total_scenarios: number;
  measured_count: number;
  failed_count: number;
  unrun_count: number;
  primary_root_cause_accuracy_pct: number | null;
  avg_timeline_correctness_pct: number | null;
  avg_token_reduction_pct: number;
  results: ScenarioEvaluationResult[];
}
