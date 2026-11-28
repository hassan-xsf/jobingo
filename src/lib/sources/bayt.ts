import * as cheerio from "cheerio";
import type { JobSource, RawJob, SourceQuery } from "./types";
import { cached, detectJobType, detectRemote, fetchText, matchesQuery } from "./util";

// Pure parsing + fetch (no Node or DB imports): shared by the server source and the browser extension.

/** bayt.com: Pakistan + Gulf (UAE, Saudi, Qatar…) job board. Server-rendered list pages, ~20-50 cards each. */

const COUNTRY: [RegExp, string][] = [
  [/pakistan|lahore|karachi|islamabad|rawalpindi|faisalabad|peshawar|multan|hyderabad|quetta|sialkot|gujranwala/i, "pakistan"],
  [/\buae\b|emirates|dubai|abu dhabi|sharjah|ajman/i, "uae"],
  [/saudi|riyadh|jeddah|dammam|khobar/i, "saudi-arabia"],
  [/qatar|doha/i, "qatar"],
  [/kuwait/i, "kuwait"],
  [/bahrain|manama/i, "bahrain"],
  [/oman|muscat/i, "oman"],
  [/egypt|cairo/i, "egypt"],
  [/jordan|amman/i, "jordan"],
];
const PAGES = 2;

/** The Bayt country for a location; Pakistan when none is named (this platform's main audience). */
export function baytCountry(location: string): string {
  return COUNTRY.find(([re]) => re.test(location))?.[1] ?? "pakistan";
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

export function baytSearchUrl(keywords: string, location: string, page = 1): string {
  return `https://www.bayt.com/en/${baytCountry(location)}/jobs/${slug(keywords) || "software"}-jobs/${page > 1 ? `?page=${page}` : ""}`;
}

export function parseBaytHtml(html: string): RawJob[] {
  const $ = cheerio.load(html);
  const jobs: RawJob[] = [];
  $("li[data-js-job]").each((_, el) => {
    const li = $(el);
    const a = li.find("h2 a[href]").first();
    const href = a.attr("href");
    const title = a.text().trim();
    const company = li.find(".job-company-location-wrapper").first().text().replace(/\s+/g, " ").trim();
    if (!href || !title || !company) return;
    const location = li.find(".jb-label-location").text().replace(/\s+/g, " ").trim();
    const description = li.find(".jb-descr").text().replace(/^\s*Summary:\s*/, "").replace(/\s+/g, " ").trim();
    const ts = Number(li.find("[data-automation-jobactivedate]").attr("data-automation-jobactivedate"));
    jobs.push({
      source: "bayt",
      externalId: li.attr("data-job-id") ?? null,
      url: new URL(href, "https://www.bayt.com").toString(),
      title,
      company,
      location,
      remote: detectRemote(location, `${title} ${description}`),
      jobType: detectJobType(title, description),
      description,
      ats: "other",
      postedAt: ts > 0 ? new Date(ts * 1000) : null,
    });
  });
  return jobs;
}

export const baytSource: JobSource = {
  id: "bayt",
  region: "pk",
  name: "Bayt (Pakistan & Gulf)",
  kind: "your browser (via the extension)",
  // Bayt's bot wall 403s Node's fetch but serves real Chrome, so only extensions fetch it.
  browserOnly: true,
  async search(q: SourceQuery) {
    const groups = q.keywords.split(",").map((g) => g.trim()).filter(Boolean).slice(0, 3);
    const jobs: RawJob[] = [];
    for (const term of groups.length ? groups : [""]) {
      for (let page = 1; page <= PAGES; page++) {
        const url = baytSearchUrl(term, q.location, page);
        const cards = parseBaytHtml(await cached(`bayt:${url}`, () => fetchText(url)));
        jobs.push(...cards.filter((c) => !jobs.some((j) => j.externalId === c.externalId)));
        if (cards.length < 15 || (q.deadline && Date.now() > q.deadline)) break;
      }
    }
    // Bayt matched the keywords loosely; the country is in the URL, so skip the location token check.
    return jobs.filter((j) => matchesQuery(j, { ...q, location: "" })).slice(0, q.limit);
  },
};
