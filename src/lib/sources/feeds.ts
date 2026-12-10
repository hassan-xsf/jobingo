import type { JobSource, RawJob, Region } from "./types";
import { cached, detectJobType, detectRemote, fetchText, matchesQuery, stripHtml } from "./util";

/**
 * RSS / Atom job boards. A new feed board is one `feedSource({...})`: the urls, plus a `map` that pulls title and
 * company out of an item (every board packs them differently). Everything else (dedupe, filters, dates) is shared.
 */

export interface FeedItem {
  title: string;
  link: string;
  /** Raw HTML of <description>/<content:encoded>/<summary>. */
  html: string;
  date: Date | null;
  /** Any other tag's text, e.g. tag("dc:creator"), tag("job:company"). */
  tag(name: string): string;
}

const decode = (s: string) =>
  s
    .replace(/^\s*<!\[CDATA\[|\]\]>\s*$/g, "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&amp;/g, "&")
    .trim();

export function parseFeed(xml: string): FeedItem[] {
  return [...xml.matchAll(/<(item|entry)\b[^>]*>([\s\S]*?)<\/\1>/g)].map(([, , body]) => {
    const tag = (name: string) => decode(new RegExp(`<${name}\\b[^>]*>([\\s\\S]*?)</${name}>`).exec(body)?.[1] ?? "");
    const date = new Date(tag("pubDate") || tag("published") || tag("updated") || tag("dc:date"));
    return {
      title: tag("title"),
      // Atom: <link href="..."/>
      link: tag("link") || (/<link\b[^>]*href="([^"]+)"/.exec(body)?.[1] ?? "") || tag("guid"),
      html: tag("content:encoded") || tag("description") || tag("content") || tag("summary"),
      date: Number.isNaN(date.getTime()) ? null : date,
      tag,
    };
  });
}

/** "Senior Dev at Acme" → ["Senior Dev", "Acme"]; splits on the last separator. */
export function splitLast(s: string, sep: string): [string, string] {
  const i = s.lastIndexOf(sep);
  return i > 0 ? [s.slice(0, i).trim(), s.slice(i + sep.length).trim()] : [s.trim(), ""];
}

type Mapped = Partial<RawJob> & { title: string; company: string };

export function feedSource(o: {
  id: string;
  name: string;
  region: Region;
  urls: string[];
  kind?: string;
  /** Every job on the board is remote. */
  remote?: boolean;
  map(item: FeedItem): Mapped | null;
}): JobSource {
  const toJobs = (xml: string): RawJob[] =>
    parseFeed(xml).flatMap((item) => {
      if (!/^https?:\/\//.test(item.link)) return [];
      const m = o.map(item);
      if (!m?.title || !m.company) return [];
      const description = m.description ?? stripHtml(item.html);
      const location = m.location ?? (o.remote ? "Remote" : "");
      return [
        {
          source: o.id,
          externalId: item.link,
          url: item.link,
          applyUrl: item.link,
          location,
          remote: o.remote || detectRemote(location, description),
          jobType: detectJobType(m.title, description),
          ats: "other",
          postedAt: item.date,
          ...m,
          description,
        },
      ];
    });
  const all = async (deadline?: number) => {
    const jobs: RawJob[] = [];
    for (const url of o.urls) {
      const xml = await cached(`feed:${url}`, () => fetchText(url)).catch(() => "");
      jobs.push(...toJobs(xml).filter((g) => !jobs.some((j) => j.url === g.url)));
      if (deadline && Date.now() > deadline) break;
    }
    return jobs;
  };
  return {
    id: o.id,
    name: o.name,
    region: o.region,
    kind: o.kind ?? "public RSS feed",
    async latest(n) {
      return n === 1 ? all() : [];
    },
    async search(q) {
      return (await all(q.deadline)).filter((j) => matchesQuery(j, q)).slice(0, q.limit);
    },
  };
}

// ── boards ───────────────────────────────────────────────────────────────────

const atCompany = (i: FeedItem): Mapped => {
  const [title, company] = splitLast(i.title, " at ");
  return { title, company };
};

export const remotefirstSource = feedSource({
  id: "remotefirst",
  name: "Remote First Jobs",
  region: "remote",
  remote: true,
  urls: ["https://remotefirstjobs.com/rss/jobs.rss"],
  map: atCompany,
});

export const nodeskSource = feedSource({
  id: "nodesk",
  name: "NoDesk",
  region: "remote",
  remote: true,
  urls: ["https://nodesk.co/remote-jobs/index.xml", "https://nodesk.co/remote-jobs/engineering/index.xml", "https://nodesk.co/remote-jobs/design/index.xml"],
  map: atCompany,
});

export const jobspressoSource = feedSource({
  id: "jobspresso",
  name: "Jobspresso",
  region: "remote",
  remote: true,
  urls: ["https://jobspresso.co/?feed=job_feed"],
  // <dc:creator>Netflix<br>⚲&nbsp;United States</dc:creator>
  map: (i) => {
    const [company, where] = i.tag("dc:creator").split(/<br\s*\/?>/i);
    const region = stripHtml(where ?? "").replace(/^⚲\s*/, "");
    return { title: i.title, company: stripHtml(company), location: region ? `Remote (${region})` : "Remote" };
  },
});

export const vuejobsSource = feedSource({
  id: "vuejobs",
  name: "VueJobs",
  region: "tech",
  urls: ["https://vuejobs.com/feed"],
  // <p><strong>Employer:</strong> JUMBO</p><p><strong>Location:</strong> Veghel, NL</p>
  map: (i) => {
    const text = stripHtml(i.html);
    const field = (k: string) => new RegExp(`${k}:\\s*([^\\n]+)`).exec(text)?.[1]?.trim() ?? "";
    return { title: i.title, company: field("Employer"), location: field("Location") };
  },
});

export const pythonorgSource = feedSource({
  id: "pythonorg",
  name: "Python.org Jobs",
  region: "tech",
  urls: ["https://www.python.org/jobs/feed/rss/"],
  // title "Senior Engineer, Acme Inc"; description starts with the location, then the HTML body.
  map: (i) => {
    const [title, company] = splitLast(i.title, ", ");
    const location = i.html.split("<", 1)[0].trim();
    return { title, company, location };
  },
});

export const larajobsSource = feedSource({
  id: "larajobs",
  name: "LaraJobs",
  region: "tech",
  urls: ["https://larajobs.com/feed"],
  map: (i) => ({
    title: i.title,
    company: i.tag("job:company") || i.tag("dc:creator"),
    location: i.tag("job:location"),
    salary: i.tag("job:salary") || null,
    description: [stripHtml(i.html), i.tag("job:tags") && `Tags: ${i.tag("job:tags")}`].filter(Boolean).join("\n\n"),
  }),
});
