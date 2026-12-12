import { env } from "@/lib/env";
import { enc, terms, where } from "./tab-boards";
import type { JobSource, RawJob } from "./types";
import { cached, detectJobType, detectRemote, fetchJson, matchesQuery, stripHtml } from "./util";

// Server-only (reads env): Jooble's free partner REST API. Key from https://jooble.org/api/about, set JOOBLE_API_KEY.

interface JoobleJob {
  title: string;
  location?: string;
  snippet?: string;
  salary?: string;
  source?: string;
  type?: string;
  link: string;
  company?: string;
  updated?: string;
}

export function mapJooble(jobs: JoobleJob[]): RawJob[] {
  return jobs
    .filter((j) => j.title && j.link && j.company)
    .map((j) => {
      const description = stripHtml(j.snippet);
      const location = (j.location ?? "").trim();
      const detected = detectJobType(j.title, `${j.type ?? ""} ${description}`);
      const posted = j.updated ? new Date(j.updated) : null;
      return {
        source: "jooble-api",
        externalId: j.link, // ids exceed 2^53 and lose digits in JSON.parse
        url: j.link,
        applyUrl: j.link,
        title: stripHtml(j.title),
        company: j.company!.trim(),
        location,
        remote: detectRemote(location, description),
        jobType: detected,
        description,
        salary: j.salary || null,
        ats: "other",
        postedAt: posted && !Number.isNaN(posted.getTime()) ? posted : null,
      };
    });
}

export const joobleApiSource: JobSource = {
  id: "jooble-api",
  name: "Jooble (API)",
  region: "global",
  kind: "free partner API (needs JOOBLE_API_KEY), aggregates Pakistani and global boards",
  serverOnly: true,
  async search(q) {
    const location = q.remoteOnly ? "Remote" : where(q) || "Pakistan";
    const jobs: RawJob[] = [];
    for (const keywords of terms(q)) {
      if (q.deadline && Date.now() > q.deadline) break;
      const body = JSON.stringify({ keywords, location, page: "1" });
      const r = await cached(`jooble-api:${body}`, () =>
        fetchJson<{ jobs?: JoobleJob[] }>(`https://jooble.org/api/${enc(env.JOOBLE_API_KEY)}`, { method: "POST", headers: { "Content-Type": "application/json" }, body }),
      );
      for (const j of mapJooble(r.jobs ?? [])) if (!jobs.some((x) => x.url === j.url)) jobs.push(j);
    }
    return jobs.filter((j) => matchesQuery(j, q)).slice(0, q.limit);
  },
};
