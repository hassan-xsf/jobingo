import type { ReactNode } from "react";
import { cn } from "@/components/cn";
import { STATUS_TONE, TONE_CLASSES, type Tone } from "@/components/tones";
import { humanize } from "@/components/format";

export function Pill({ tone = "neutral", dot = true, className, title, children }: { tone?: Tone; dot?: boolean; className?: string; title?: string; children: ReactNode }) {
  const t = TONE_CLASSES[tone];
  return (
    <span title={title} className={cn("inline-flex h-5 items-center gap-1.5 whitespace-nowrap rounded-full px-2 text-2xs font-medium ring-1 ring-inset", t.pill, className)}>
      {dot ? <span className={cn("size-1.5 rounded-full", t.dot)} aria-hidden /> : null}
      {children}
    </span>
  );
}

/** Any Jobingo status string (job, application, email, run, contact email status). */
export function StatusPill({ status, className }: { status: string; className?: string }) {
  return (
    <Pill tone={STATUS_TONE[status] ?? "neutral"} className={cn(status === "running" && "[&>span]:animate-pulse", className)}>
      {humanize(status)}
    </Pill>
  );
}

export function DryRunBadge({ className }: { className?: string }) {
  return (
    <span title="Dry run: nothing was actually sent" className={cn("inline-flex h-4 shrink-0 items-center whitespace-nowrap rounded border border-tone-amber/30 bg-tone-amber/10 px-1 font-mono text-[10px] font-medium uppercase tracking-wider text-tone-amber", className)}>
      Dry run
    </span>
  );
}

export function GeneratedByBadge({ value, className }: { value: string | null | undefined; className?: string }) {
  if (!value) return null;
  const ai = value === "ai";
  return (
    <span className={cn("inline-flex h-4 items-center rounded border px-1 font-mono text-[10px] font-medium uppercase tracking-wider", ai ? "border-tone-violet/30 bg-tone-violet/10 text-tone-violet" : "border-border-strong bg-surface-3 text-muted", className)}>
      {ai ? "AI" : "Template"}
    </span>
  );
}
