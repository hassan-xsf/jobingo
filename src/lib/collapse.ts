// No imports: pages and checks use this.

const SUFFIX = /\b(pvt|private|ltd|limited|inc|llc|llp|co|corp|corporation|company|plc|gmbh|smc|the)\b/g;
/** "Systems (Pvt.) Ltd." and "Systems Limited" → "systems". */
export const normCompany = (c: string) => c.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(SUFFIX, " ").replace(/\s+/g, " ").trim();

/**
 * One row per (company, title): the same opening posted for several cities, or on several boards, shows once, first
 * (best-ranked) copy kept, with the other copies' locations in `more`.
 * shortcut: collapses within one page of results only; copies on the next page still show there.
 */
export function collapseDupes<T extends { title: string; company: string; location: string }>(rows: T[]): (T & { more: string[] })[] {
  const out = new Map<string, T & { more: string[] }>();
  for (const r of rows) {
    const key = `${normCompany(r.company)}|${r.title.toLowerCase().replace(/\s+/g, " ").trim()}`;
    const first = out.get(key);
    if (!first) out.set(key, { ...r, more: [] });
    else if (r.location && r.location !== first.location && !first.more.includes(r.location)) first.more.push(r.location);
    else first.more.push(""); // same place on another board: still a copy
  }
  return [...out.values()];
}

/** "+2 locations" / "+1 copy" note for a collapsed row, or "". */
export function moreNote(more: string[]): string {
  const places = more.filter(Boolean).length;
  if (places) return `+${places} location${places === 1 ? "" : "s"}`;
  return more.length ? `+${more.length} cop${more.length === 1 ? "y" : "ies"}` : "";
}
