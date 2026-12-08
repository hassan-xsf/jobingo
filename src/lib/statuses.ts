// No imports: client components use these too.
export const STATUSES = ["new", "saved", "applying", "attention", "applied", "responded", "interview", "offer", "accepted", "rejected", "hidden"] as const;
const LABEL: Record<string, string> = { attention: "Needs attention", responded: "Got a response" };
export const statusLabel = (s: string) => LABEL[s] ?? s[0].toUpperCase() + s.slice(1);

/** Statuses after applying: the "All applied" tab, where each job's outcome is tracked. */
export const TRACKED = ["applied", "responded", "interview", "offer", "accepted", "rejected"] as const;
