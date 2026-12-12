import { AlertOctagon, AlertTriangle, CheckCircle2, Info, ShieldAlert } from "lucide-react";

interface SeverityIndicatorProps {
  severity: string;
  size?: "sm" | "md";
}

const SEVERITY_CONFIG: Record<
  string,
  { label: string; textClass: string; bgClass: string; Icon: typeof AlertOctagon }
> = {
  CRITICAL: {
    label: "CRITICAL",
    textClass: "text-red-400",
    bgClass: "bg-red-500/10 border-red-500/30",
    Icon: AlertOctagon,
  },
  HIGH: {
    label: "HIGH",
    textClass: "text-orange-400",
    bgClass: "bg-orange-500/10 border-orange-500/30",
    Icon: ShieldAlert,
  },
  ERROR: {
    label: "ERROR",
    textClass: "text-red-400",
    bgClass: "bg-red-500/10 border-red-500/30",
    Icon: AlertOctagon,
  },
  MEDIUM: {
    label: "MEDIUM",
    textClass: "text-yellow-400",
    bgClass: "bg-yellow-500/10 border-yellow-500/30",
    Icon: AlertTriangle,
  },
  WARN: {
    label: "WARN",
    textClass: "text-yellow-400",
    bgClass: "bg-yellow-500/10 border-yellow-500/30",
    Icon: AlertTriangle,
  },
  LOW: {
    label: "LOW",
    textClass: "text-emerald-400",
    bgClass: "bg-emerald-500/10 border-emerald-500/30",
    Icon: CheckCircle2,
  },
  INFO: {
    label: "INFO",
    textClass: "text-blue-400",
    bgClass: "bg-blue-500/10 border-blue-500/30",
    Icon: Info,
  },
};

export function SeverityIndicator({ severity, size = "md" }: SeverityIndicatorProps) {
  const key = severity.toUpperCase();
  const cfg = SEVERITY_CONFIG[key] || SEVERITY_CONFIG.INFO;
  const Icon = cfg.Icon;

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded border font-mono font-medium tracking-tight whitespace-nowrap shrink-0 ${cfg.bgClass} ${cfg.textClass} ${
        size === "sm" ? "px-2 py-0.5 text-[11px]" : "px-2.5 py-1 text-xs"
      }`}
    >
      <Icon className={size === "sm" ? "h-3 w-3" : "h-3.5 w-3.5"} aria-hidden="true" />
      <span>{cfg.label}</span>
    </span>
  );
}
