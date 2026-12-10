import type { JobSource, RawJob } from "./types";
import { cached, detectJobType, fetchJson, matchesQuery, stripHtml } from "./util";

/** remoteok.com/api: the whole feed in one call (first element is the legal notice). Terms: link back to `url`. */

interface RemoteOkJob {
  id?: string;
  epoch?: number;
  company?: string;
  position?: string;
  tags?: string[];
  description?: string;
  location?: string;
  apply_url?: string;
  url?: string;
  salary_min?: number;
  salary_max?: number;
}

export function mapRemoteOk(feed: RemoteOkJob[]): RawJob[] {
  return feed
    .filter((j) => j.id && j.position && j.company && j.url)
    .map((j) => {
      const description = stripHtml(j.description);
      return {
        source: "remoteok",
        externalId: j.id!,
        url: j.url!,
        applyUrl: j.apply_url || j.url!,
        title: j.position!,
        company: j.company!,
        location: j.location || "Remote",
        remote: true,
        jobType: detectJobType(j.position!, description),
        description: j.tags?.length ? `${description}\n\nTags: ${j.tags.join(", ")}` : description,
        salary: j.salary_max ? `$${j.salary_min}-$${j.salary_max}` : null,
        ats: "other",
        postedAt: j.epoch ? new Date(j.epoch * 1000) : null,
      };
    });
}

export const remoteokSource: JobSource = {
  id: "remoteok",
  region: "remote",
  name: "Remote OK",
  kind: "free public API, remote only",
  async latest(n) {
    return n === 1 ? mapRemoteOk(await cached("remoteok", () => fetchJson<RemoteOkJob[]>("https://remoteok.com/api"))) : [];
  },
  async search(q) {
    const feed = await cached("remoteok", () => fetchJson<RemoteOkJob[]>("https://remoteok.com/api"));
    return mapRemoteOk(feed)
      .filter((j) => matchesQuery(j, q))
      .slice(0, q.limit);
  },
};
