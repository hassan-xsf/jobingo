import { cn } from "@/components/cn";

/** AI score (violet "AI") when present, else the rule score. Colour by band. */
export function ScoreBadge({ score, aiScore, title }: { score: number; aiScore: number | null; title?: string }) {
  const v = aiScore ?? score;
  const band = v >= 75 ? "text-tone-green border-tone-green/30 bg-tone-green/10" : v >= 50 ? "text-tone-amber border-tone-amber/30 bg-tone-amber/10" : "text-muted border-border-strong bg-surface-2";
  return (
    <span
      title={title ?? (aiScore !== null ? `AI ${aiScore} · rules ${score}` : `Rule score ${score}`)}
      className={cn("num inline-flex h-5 min-w-9 items-center justify-center gap-1 rounded border px-1 text-2xs font-semibold", band)}
    >
      {v}
      {aiScore !== null ? <span className="font-mono text-[9px] text-tone-violet">AI</span> : null}
    </span>
  );
}
