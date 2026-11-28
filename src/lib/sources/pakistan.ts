import * as cheerio from "cheerio";
import type { JobSource, RawJob, SourceQuery } from "./types";
import { cached, detectJobType, detectRemote, fetchText, matchesQuery, stripHtml } from "./util";

/** Pakistani job boards. All logged-out HTML pages; no keys. */

const terms = (q: SourceQuery) => {
  const t = q.keywords.split(",").map((g) => g.trim()).filter(Boolean).slice(0, 3);
  return t.length ? t : ["software"];
};
const late = (q: SourceQuery) => !!q.deadline && Date.now() > q.deadline;
const TYPES: [RegExp, string][] = [
  [/intern/i, "internship"],
  [/part/i, "parttime"],
  [/contract|consult|temporary|freelance|project/i, "contract"],
  [/full|permanent/i, "fulltime"],
];
const typeOf = (title: string, desc: string, raw: string) => {
  const t = detectJobType(title, desc);
  return t !== "unknown" ? t : (TYPES.find(([re]) => re.test(raw))?.[1] ?? "unknown");
};
const date = (s: string | undefined) => {
  const d = s ? new Date(s) : null;
  return d && !Number.isNaN(d.getTime()) ? d : null;
};

/** The JSON object literal that follows `marker` in a page script (string-aware brace matching). */
export function jsonAfter(html: string, marker: string): unknown {
  const start = html.indexOf("{", html.indexOf(marker) + marker.length);
  if (html.indexOf(marker) < 0 || start < 0) return null;
  let depth = 0;
  let str = false;
  for (let i = start; i < html.length; i++) {
    const c = html[i];
    if (str) {
      if (c === "\\") i++;
      else if (c === '"') str = false;
    } else if (c === '"') str = true;
    else if (c === "{") depth++;
    else if (c === "}" && --depth === 0) {
      try {
        return JSON.parse(html.slice(start, i + 1));
      } catch {
        return null;
      }
    }
  }
  return null;
}

// ── Rozee.pk ─────────────────────────────────────────────────────────────────

interface RozeeJob {
  jid: string;
  title: string;
  company?: string;
  city?: string;
  country?: string;
  type?: string;
  created_at?: string;
  description_raw?: string;
  description?: string;
  permaLink: string;
  experience_text?: string;
}

export function parseRozee(html: string): RawJob[] {
  const r = (jsonAfter(html, "var apResp =") as { response?: { jobs?: { basic?: RozeeJob[]; sponsored?: RozeeJob[] } } } | null)?.response?.jobs;
  return [...(r?.sponsored ?? []), ...(r?.basic ?? [])]
    .filter((j) => j.jid && j.title && j.company && j.permaLink)
    .map((j) => {
      const description = stripHtml(j.description_raw || j.description);
      const city = j.city && !/all cities/i.test(j.city) ? j.city : "";
      const location = [city, j.country || "Pakistan"].filter(Boolean).join(", ");
      const url = `https://www.rozee.pk/${j.permaLink}`;
      return {
        source: "rozee",
        externalId: j.jid,
        url,
        applyUrl: url,
        title: j.title,
        company: j.company!,
        location,
        remote: detectRemote(`${location} ${j.title}`, description),
        jobType: typeOf(j.title, description, j.type ?? ""),
        description: j.experience_text ? `${description}\n\nExperience: ${j.experience_text}` : description,
        ats: "other",
        postedAt: date(j.created_at),
      };
    });
}

export const rozeeSource: JobSource = {
  id: "rozee",
  name: "Rozee.pk",
  region: "pk",
  kind: "logged-out search page, Pakistan's largest board",
  // "all" = every open job, newest first, 20 a page.
  async latest(n) {
    const url = `https://www.rozee.pk/job/jsearch/q/all${n > 1 ? `/fpn/${(n - 1) * 20}` : ""}`;
    return parseRozee(await cached(`rozee:${url}`, () => fetchText(url), 2 * 60_000));
  },
  async search(q) {
    const jobs: RawJob[] = [];
    for (const term of terms(q)) {
      for (let page = 0; page < 2 && !late(q); page++) {
        const url = `https://www.rozee.pk/job/jsearch/q/${encodeURIComponent(term)}${page ? `/fpn/${page * 20}` : ""}`;
        const got = parseRozee(await cached(`rozee:${url}`, () => fetchText(url)));
        jobs.push(...got.filter((g) => !jobs.some((j) => j.url === g.url)));
        if (got.length < 20) break;
      }
    }
    // Rozee's own search is loose (falls back to unrelated jobs), so our keyword match runs too.
    return jobs.filter((j) => matchesQuery(j, q)).slice(0, q.limit);
  },
};

// ── BrightSpyre ──────────────────────────────────────────────────────────────

/** Cards carry schema.org RDFa (typeof="JobPosting" / property="..."). */
export function parseBrightSpyre(html: string): RawJob[] {
  const $ = cheerio.load(html);
  return $("[typeof=JobPosting]")
    .toArray()
    .flatMap((el) => {
      const prop = (p: string) => $(el).find(`[property=${p}]`).first();
      const a = $(el).find("a.title-job").first();
      const href = a.attr("href");
      const title = a.text().trim();
      const company = prop("name").text().trim();
      if (!href || !title || !company) return [];
      const url = new URL(href, "https://resume.brightspyre.com").href;
      const city = prop("addressLocality").text().trim();
      const location = [city !== "-" ? city : "", "Pakistan"].filter(Boolean).join(", ");
      const description = stripHtml(prop("description").html());
      return [
        {
          source: "brightspyre",
          externalId: href.split("/").pop(),
          url,
          applyUrl: url,
          title,
          company,
          location,
          remote: detectRemote(`${location} ${title}`, description),
          jobType: typeOf(title, description, prop("employmentType").text()),
          description,
          ats: "other",
          postedAt: date(prop("datePosted").attr("content") || prop("datePosted").text().trim()),
        },
      ];
    });
}

export const brightspyreSource: JobSource = {
  id: "brightspyre",
  name: "BrightSpyre",
  region: "pk",
  kind: "logged-out search page",
  async latest(n) {
    const url = `https://resume.brightspyre.com/jobs${n > 1 ? `?page=${n}` : ""}`;
    return parseBrightSpyre(await cached(`brightspyre:${url}`, () => fetchText(url), 2 * 60_000));
  },
  async search(q) {
    const jobs: RawJob[] = [];
    for (const term of terms(q)) {
      if (late(q)) break;
      const url = `https://resume.brightspyre.com/jobs?${new URLSearchParams({ query: term })}`;
      jobs.push(...parseBrightSpyre(await cached(`brightspyre:${url}`, () => fetchText(url))).filter((g) => !jobs.some((j) => j.url === g.url)));
    }
    return jobs.filter((j) => matchesQuery(j, q)).slice(0, q.limit);
  },
};

// ── CareerOkay ───────────────────────────────────────────────────────────────

export function parseCareerOkay(html: string): RawJob[] {
  const $ = cheerio.load(html);
  return $(".job-style1")
    .toArray()
    .flatMap((el) => {
      const a = $(el).find("h3 a").first();
      const href = a.attr("href");
      const title = a.text().trim();
      const meta = $(el).find(".job-content > p").first();
      const company = meta.clone().children().remove().end().text().replace(/\s+/g, " ").replace(/[\s -]+$/, "").trim();
      if (!href || !title || !company) return [];
      const location = meta.find(".post-stats-line a").map((_, x) => $(x).text().replace(/,\s*$/, "").trim()).get().filter(Boolean).join(", ");
      const stats = $(el).find("p.post-stats-line span").map((_, x) => $(x).text().trim()).get();
      const salary = stats.find((s) => /PKR|\d+k/i.test(s)) ?? null;
      const url = new URL(href, "https://www.careerokay.com").href;
      const description = stripHtml($(el).find("dl").html());
      return [
        {
          source: "careerokay",
          externalId: /(\d+)$/.exec(href)?.[1] ?? href,
          url,
          applyUrl: url,
          title,
          company,
          location,
          remote: detectRemote(`${location} ${title}`, description),
          jobType: typeOf(title, description, stats.join(" ")),
          description,
          salary,
          ats: "other",
          postedAt: date(stats[0]?.replace(/,(\d{4})$/, ", $1")),
        },
      ];
    });
}

export const careerokaySource: JobSource = {
  id: "careerokay",
  name: "CareerOkay",
  region: "pk",
  kind: "logged-out search page",
  // Its listing has no working pagination: page 1 only.
  async latest(n) {
    return n === 1 ? parseCareerOkay(await cached("careerokay:latest", () => fetchText("https://www.careerokay.com/jobs"), 2 * 60_000)) : [];
  },
  async search(q) {
    const jobs: RawJob[] = [];
    for (const term of terms(q)) {
      if (late(q)) break;
      const url = `https://www.careerokay.com/jobs?${new URLSearchParams({ keyword: term })}`;
      jobs.push(...parseCareerOkay(await cached(`careerokay:${url}`, () => fetchText(url))).filter((g) => !jobs.some((j) => j.url === g.url)));
    }
    return jobs.filter((j) => matchesQuery(j, q)).slice(0, q.limit);
  },
};
