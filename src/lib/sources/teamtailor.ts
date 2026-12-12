import { latestBoards, searchBoards, type Board } from "./ats-common";
import { parseFeed } from "./feeds";
import type { JobSource, RawJob } from "./types";
import { cached, detectJobType, detectRemote, fetchText, stripHtml } from "./util";

/** Teamtailor career sites' public RSS. Board slug = subdomain: "acme" (acme.teamtailor.com) or "acme.na" (North America). */
export function parseTeamtailor(xml: string, b: Board): RawJob[] {
  return parseFeed(xml).flatMap((i) => {
    if (!i.title || !/^https?:\/\//.test(i.link)) return [];
    const remote = i.tag("remoteStatus") === "fully";
    const places = [...i.tag("tt:locations").matchAll(/<tt:location>([\s\S]*?)<\/tt:location>/g)].map(([, l]) => {
      const f = (k: string) => new RegExp(`<tt:${k}>([^<]*)</tt:${k}>`).exec(l)?.[1]?.trim();
      return [...new Set([f("city") || f("name"), f("country")].filter(Boolean))].join(", ");
    });
    const place = [...new Set(places.filter(Boolean))].join(" / ");
    const location = place ? `${place}${remote ? " (Remote)" : ""}` : remote ? "Remote" : "";
    const description = stripHtml(i.html);
    return [
      {
        source: "teamtailor",
        externalId: `${b.slug}:${/\/jobs\/(\d+)/.exec(i.link)?.[1] ?? i.link}`,
        url: i.link,
        applyUrl: i.link,
        title: i.title.trim(),
        company: b.name,
        companyDomain: b.domain,
        location,
        remote: remote || detectRemote(location, description),
        jobType: detectJobType(i.title, description),
        description,
        ats: "teamtailor",
        postedAt: i.date,
      },
    ];
  });
}

export const teamtailorBoard = (slug: string) => cached(`teamtailor:${slug}`, () => fetchText(`https://${encodeURIComponent(slug)}.teamtailor.com/jobs.rss`));

const fetchBoard = async (b: Board) => parseTeamtailor(await teamtailorBoard(b.slug), b);

export const teamtailorSource: JobSource = {
  id: "teamtailor",
  region: "ats",
  name: "Teamtailor",
  kind: "free, public career-site RSS",
  search: (q) => searchBoards("teamtailor", q, fetchBoard),
  latest: (page) => latestBoards("teamtailor", page, fetchBoard),
};
