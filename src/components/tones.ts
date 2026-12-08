export type Tone = "neutral" | "sky" | "amber" | "teal" | "indigo" | "violet" | "green" | "red" | "rose" | "orange";

/** Static class strings so Tailwind can see every combination. */
export const TONE_CLASSES: Record<Tone, { pill: string; dot: string; text: string; bar: string }> = {
  neutral: { pill: "bg-tone-neutral/10 text-tone-neutral ring-tone-neutral/20", dot: "bg-tone-neutral", text: "text-tone-neutral", bar: "bg-tone-neutral" },
  sky: { pill: "bg-tone-sky/10 text-tone-sky ring-tone-sky/25", dot: "bg-tone-sky", text: "text-tone-sky", bar: "bg-tone-sky" },
  amber: { pill: "bg-tone-amber/10 text-tone-amber ring-tone-amber/25", dot: "bg-tone-amber", text: "text-tone-amber", bar: "bg-tone-amber" },
  teal: { pill: "bg-tone-teal/10 text-tone-teal ring-tone-teal/25", dot: "bg-tone-teal", text: "text-tone-teal", bar: "bg-tone-teal" },
  indigo: { pill: "bg-tone-indigo/10 text-tone-indigo ring-tone-indigo/25", dot: "bg-tone-indigo", text: "text-tone-indigo", bar: "bg-tone-indigo" },
  violet: { pill: "bg-tone-violet/10 text-tone-violet ring-tone-violet/25", dot: "bg-tone-violet", text: "text-tone-violet", bar: "bg-tone-violet" },
  green: { pill: "bg-tone-green/10 text-tone-green ring-tone-green/25", dot: "bg-tone-green", text: "text-tone-green", bar: "bg-tone-green" },
  red: { pill: "bg-tone-red/10 text-tone-red ring-tone-red/25", dot: "bg-tone-red", text: "text-tone-red", bar: "bg-tone-red" },
  rose: { pill: "bg-tone-rose/10 text-tone-rose ring-tone-rose/20", dot: "bg-tone-rose", text: "text-tone-rose", bar: "bg-tone-rose" },
  orange: { pill: "bg-tone-orange/10 text-tone-orange ring-tone-orange/25", dot: "bg-tone-orange", text: "text-tone-orange", bar: "bg-tone-orange" },
};

/** One tone per status string used anywhere in Jobingo (user_jobs, applications, emails, job_runs). */
export const STATUS_TONE: Record<string, Tone> = {
  new: "sky",
  saved: "teal",
  applying: "amber",
  attention: "amber",
  applied: "indigo",
  interview: "violet",
  offer: "green",
  rejected: "rose",
  hidden: "neutral",
  filled: "amber",
  submitted: "indigo",
  draft: "neutral",
  queued: "amber",
  sent: "indigo",
  replied: "green",
  bounced: "red",
  cancelled: "neutral",
  failed: "red",
  skipped: "neutral",
  running: "sky",
  success: "green",
  partial: "amber",
  error: "red",
  verified: "green",
  pattern: "teal",
  site: "teal",
  guess: "amber",
  invalid: "red",
  unknown: "neutral",
};
