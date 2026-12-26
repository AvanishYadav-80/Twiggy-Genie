import { useState } from "react";
import { ChevronDown, ChevronRight, ShieldAlert, ShieldCheck, Wrench, Clock, CheckCircle2, XCircle } from "lucide-react";
import type { ToolTraceEntry } from "../api";

const FLAG_STYLES: Record<string, string> = {
  ALLOWED: "bg-emerald-50 text-emerald-700 border-emerald-200",
  ORDER_PLACED: "bg-emerald-50 text-emerald-700 border-emerald-200",
  CONFIRMATION_ISSUED: "bg-orange-50 text-orange-700 border-orange-200",
  INJECTION_SANITIZED: "bg-amber-50 text-amber-800 border-amber-200",
  HIGH_VALUE_GATE: "bg-amber-50 text-amber-800 border-amber-300",
  CLOSED_RESTAURANT: "bg-rose-50 text-rose-700 border-rose-200",
};

function getFlagStyle(flag: string): string {
  if (flag.startsWith("BLOCKED:")) return "bg-rose-50 text-rose-700 border-rose-200";
  return FLAG_STYLES[flag] ?? "bg-stone-100 text-stone-700 border-stone-200";
}

export function ToolTraceList({ traces }: { traces: ToolTraceEntry[] }) {
  const [expanded, setExpanded] = useState<string | null>(null);
  if (!traces.length) return null;

  return (
    <div className="mb-2.5 flex flex-col gap-1.5">
      {traces.map((tr) => {
        const isOpen = expanded === tr.id;
        return (
          <div
            key={tr.id}
            className={`rounded-xl border text-xs transition-colors ${
              tr.ok
                ? "border-stone-200/90 bg-white/90"
                : "border-rose-200 bg-rose-50/70"
            }`}
          >
            <button
              type="button"
              onClick={() => setExpanded(isOpen ? null : tr.id)}
              className="flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-stone-50/80 rounded-xl"
            >
              {tr.ok ? (
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
              ) : (
                <XCircle className="h-3.5 w-3.5 shrink-0 text-rose-600" />
              )}
              <span className="inline-flex items-center gap-1 font-semibold text-stone-800 font-mono">
                <Wrench className="h-3 w-3 text-[#fc8019]" />
                {tr.tool}
              </span>
              <span className="truncate text-stone-500 flex-1">{tr.summary}</span>
              <div className="hidden sm:flex items-center gap-1 shrink-0">
                {tr.flags.slice(0, 2).map((flag) => (
                  <span
                    key={flag}
                    className={`inline-flex items-center gap-0.5 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${getFlagStyle(flag)}`}
                  >
                    {flag.includes("BLOCKED") || flag.includes("INJECTION") || flag.includes("HIGH_VALUE") ? (
                      <ShieldAlert className="h-2.5 w-2.5" />
                    ) : (
                      <ShieldCheck className="h-2.5 w-2.5" />
                    )}
                    {flag.replace("BLOCKED:", "").replace(/_/g, " ")}
                  </span>
                ))}
              </div>
              <span className="inline-flex items-center gap-0.5 text-[10px] text-stone-400 shrink-0">
                <Clock className="h-2.5 w-2.5" />
                {tr.latency_ms}ms
              </span>
              {isOpen ? (
                <ChevronDown className="h-3.5 w-3.5 text-stone-400 shrink-0" />
              ) : (
                <ChevronRight className="h-3.5 w-3.5 text-stone-400 shrink-0" />
              )}
            </button>
            {isOpen && (
              <div className="border-t border-stone-200/70 bg-stone-50/70 px-3 py-2 font-mono text-[11px] text-stone-700 space-y-2 rounded-b-xl">
                <div>
                  <div className="text-[10px] font-sans font-semibold uppercase tracking-wide text-stone-400 mb-0.5">
                    Input Args
                  </div>
                  <pre className="overflow-x-auto whitespace-pre-wrap break-all">
                    {JSON.stringify(tr.args, null, 2)}
                  </pre>
                </div>
                {tr.result !== undefined && (
                  <div>
                    <div className="text-[10px] font-sans font-semibold uppercase tracking-wide text-stone-400 mb-0.5">
                      MCP Output (truncated)
                    </div>
                    <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-all">
                      {JSON.stringify(tr.result, null, 2).slice(0, 1200)}
                    </pre>
                  </div>
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
