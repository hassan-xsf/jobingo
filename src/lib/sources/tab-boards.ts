import type { JobSource, Region, SourceQuery } from "./types";

/**
 * Boards that block robots but work in a real browser. The extension opens each search page in a background tab of
 * the user's own Chrome (their IP, cookies and sign-ins), reads the rendered job cards, closes the tab. The server
 * lists them (Searches page, filters) but never runs them.
 * New board = one entry: its search URL and the RegExp its job-detail links match. Selectors only if the
 * generic card reader (card-reader.ts) gets a field wrong.
 */

export interface TabCfg {
  /** RegExp source a job-detail href must match. */
  link: string;
  /** Optional CSS selectors inside a card, when the class-name heuristics miss. */
  title?: string;
  company?: string;
  location?: string;
  /** Card selector for boards whose cards have no job link (matched to a JSON-LD ItemList by job name). */
  card?: string;
  /** Company to use when a card shows none (classifieds like OLX: private employers). */
  companyFallback?: string;
  /** Newspaper-ad boards: take the employer from the title ("ASF Jobs November 2026" → "ASF"). */
  companyFromTitle?: boolean;
}

export interface TabBoard extends JobSource {
  tab: {
    /** Search pages to open for one query. [] = this board doesn't cover the query's location. */
    urls(q: SourceQuery): string[];
    cfg: TabCfg;
    /** Where to sign in. Shown when the board hits a login wall, or up front when signing in finds more. */
    signIn?: string;
    /** Signing in shows more results (or is needed after a few pages). */
    loginHelps?: boolean;
  };
}

export const isTabBoard = (s: JobSource): s is TabBoard => "tab" in s;

export const terms = (q: SourceQuery) => {
  const t = q.keywords.split(",").map((g) => g.trim()).filter(Boolean).slice(0, 3);
  return t.length ? t : ["software engineer"];
};
export const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
export const enc = encodeURIComponent;
export const where = (q: SourceQuery) => (q.location && !/^remote$/i.test(q.location.trim()) ? q.location.trim() : "");

function tabBoard(b: { id: string; name: string; region: Region; kind?: string; tab: TabBoard["tab"] }): TabBoard {
  return {
    kind: "opens in a browser tab (needs the extension)",
    ...b,
    browserOnly: true,
    async search() {
      throw new Error("needs the Jobingo extension: this site only works in a real browser tab");
    },
  };
}

const COUNTRY_SUB: [RegExp, string][] = [
  [/pakistan|lahore|karachi|islamabad|rawalpindi|faisalabad|peshawar|multan|quetta|sialkot|gujranwala|sukkur|bahawalpur|sargodha|abbottabad|hyderabad(?!, india)/i, "pk"],
  [/\buae\b|emirates|dubai|abu dhabi|sharjah/i, "ae"],
  [/saudi|riyadh|jeddah/i, "sa"],
  [/\bindia\b|bangalore|bengaluru|mumbai|delhi|hyderabad, india|pune|chennai/i, "in"],
  [/\b(uk|united kingdom|england|london|manchester)\b/i, "uk"],
  [/canada|toronto|vancouver|montreal/i, "ca"],
  [/australia|sydney|melbourne/i, "au"],
  [/germany|deutschland|berlin|munich/i, "de"],
  [/new zealand|auckland|wellington/i, "nz"],
  [/egypt|cairo|alexandria/i, "eg"],
  [/hong kong/i, "hk"],
  [/\b(usa|us|united states|new york|california|texas|chicago|seattle|boston|san francisco|austin)\b/i, "us"],
];
/** Country code for a location ("Lahore, Pakistan" → "pk"), or undefined. */
export const sub = (loc: string) => COUNTRY_SUB.find(([re]) => re.test(loc))?.[1];
/** "Lahore, Pakistan" → "lahore". */
export const city = (q: SourceQuery) => slug(where(q).split(",")[0] ?? "");
/** The search names a country this board doesn't cover (no location = covered). */
export const outside = (q: SourceQuery, countries: string[]) => !!sub(q.location) && !countries.includes(sub(q.location)!);

export const TAB_BOARDS: TabBoard[] = [
  tabBoard({
    id: "glassdoor",
    name: "Glassdoor",
    region: "global",
    tab: {
      urls: (q) => terms(q).map((k) => `https://www.glassdoor.com/Job/jobs.htm?sc.keyword=${enc(k)}${where(q) ? `&locKeyword=${enc(where(q))}` : ""}${q.remoteOnly ? "&remoteWorkType=1" : ""}`),
      cfg: { link: "/job-listing/" },
      signIn: "https://www.glassdoor.com/profile/login_input.htm",
      loginHelps: true,
    },
  }),
  tabBoard({
    id: "ziprecruiter",
    name: "ZipRecruiter",
    region: "global",
    tab: {
      // US / Canada only.
      urls: (q) => (sub(q.location) && !["us", "ca"].includes(sub(q.location)!) ? [] : terms(q).map((k) => `https://www.ziprecruiter.com/jobs-search?search=${enc(k)}&location=${enc(where(q) || (q.remoteOnly ? "Remote" : ""))}`)),
      cfg: { link: "ziprecruiter\\.com/c/[^/]+/Job/" },
    },
  }),
  tabBoard({
    id: "jooble",
    name: "Jooble",
    region: "global",
    kind: "aggregator, picks the country site (pk.jooble.org …); needs the extension",
    tab: {
      urls: (q) => {
        const c = sub(q.location);
        const host = c && c !== "us" ? `${c}.jooble.org` : "jooble.org";
        return terms(q).map((k) => `https://${host}/SearchResult?ukw=${enc(q.remoteOnly ? `${k} remote` : k)}${where(q) ? `&rgns=${enc(where(q))}` : ""}`);
      },
      cfg: { link: "/desc/-?\\d+" },
    },
  }),
  tabBoard({
    id: "wellfound",
    name: "Wellfound (AngelList)",
    region: "tech",
    tab: {
      urls: (q) => terms(q).map((k) => (where(q) && !q.remoteOnly ? `https://wellfound.com/role/l/${slug(k)}/${slug(where(q))}` : `https://wellfound.com/role/r/${slug(k)}`)),
      cfg: { link: "wellfound\\.com/jobs/\\d+" },
      signIn: "https://wellfound.com/login",
      loginHelps: true,
    },
  }),
  tabBoard({
    id: "naukrigulf",
    name: "NaukriGulf",
    region: "gulf",
    tab: {
      urls: (q) => terms(q).map((k) => `https://www.naukrigulf.com/${slug(k)}-jobs${where(q) && sub(q.location) !== "pk" ? `-in-${slug(where(q))}` : ""}`),
      cfg: { link: "-jid-\\d+" },
    },
  }),
  tabBoard({
    id: "gulftalent",
    name: "GulfTalent",
    region: "gulf",
    tab: {
      urls: (q) => terms(q).map((k) => `https://www.gulftalent.com/jobs/search?keywords=${enc(k)}`),
      cfg: { link: "gulftalent\\.com/[a-z-]+/jobs/[a-z0-9-]+-\\d+$" },
    },
  }),
  tabBoard({
    id: "dice",
    name: "Dice",
    region: "tech",
    tab: {
      urls: (q) => terms(q).map((k) => `https://www.dice.com/jobs?q=${enc(k)}${where(q) ? `&location=${enc(where(q))}` : ""}${q.remoteOnly ? "&filters.workplaceTypes=Remote" : ""}`),
      cfg: { link: "/job-detail/" },
    },
  }),
  tabBoard({
    id: "hiringcafe",
    name: "HiringCafe",
    region: "global",
    tab: {
      urls: (q) => terms(q).map((k) => `https://hiringcafe.com/?searchState=${enc(JSON.stringify({ searchQuery: k }))}`),
      cfg: { link: "hiringcafe\\.com/job/", title: "span.line-clamp-2.font-bold", company: "span.line-clamp-3 > span.font-bold" },
    },
  }),
  tabBoard({
    id: "jobstreet",
    name: "JobStreet",
    region: "global",
    kind: "Malaysia, Singapore, Philippines, Indonesia; needs the extension",
    tab: {
      urls: (q) => {
        const m = /malaysia|kuala lumpur|singapore|philippines|manila|indonesia|jakarta/i.exec(q.location)?.[0].toLowerCase();
        if (!m) return [];
        const host = /singapore/.test(m) ? "sg" : /philippines|manila/.test(m) ? "ph" : /indonesia|jakarta/.test(m) ? "id" : "my";
        return terms(q).map((k) => `https://${host}.jobstreet.com/${slug(k)}-jobs`);
      },
      cfg: { link: "jobstreet\\.com/job/\\d+" },
    },
  }),
  // ── Added from the "top job boards" research. ✓ = card reader checked on the live site in Chrome.
  tabBoard({
    id: "olx",
    name: "OLX Jobs",
    region: "pk",
    kind: "Pakistan's biggest classifieds, jobs section; needs the extension",
    tab: {
      // ✓ Ads are often from private employers with no company name.
      urls: (q) => (outside(q, ["pk"]) ? [] : terms(q).map((k) => `https://www.olx.com.pk/jobs_c4/q-${slug(k)}`)),
      cfg: { link: "olx\\.com\\.pk/item/", companyFallback: "Employer on OLX" },
    },
  }),
  tabBoard({
    id: "careerjet",
    name: "Careerjet Pakistan",
    region: "pk",
    kind: "aggregator of Pakistani company sites and boards; needs the extension (bot check)",
    tab: {
      urls: (q) => (outside(q, ["pk"]) ? [] : terms(q).map((k) => `https://www.careerjet.com.pk/jobs?s=${enc(k)}&l=${enc(where(q) || "Pakistan")}`)),
      cfg: { link: "careerjet\\.com\\.pk/jobad/pk[0-9a-f]+" },
    },
  }),
  tabBoard({
    id: "startupjobs",
    name: "Startup.jobs (Pakistan)",
    region: "pk",
    kind: "startup jobs in Pakistan; needs the extension",
    tab: {
      // ✓ Cloudflare blocks servers; the Pakistan page takes ?q=.
      urls: (q) => (outside(q, ["pk"]) ? [] : terms(q).map((k) => `https://startup.jobs/locations/pakistan?q=${enc(k)}`)),
      cfg: { link: "startup\\.jobs/[a-z0-9-]+-\\d+$" },
    },
  }),
  tabBoard({
    id: "sjp",
    name: "Sindh Job Portal (Govt)",
    region: "pk",
    kind: "Government of Sindh's official hiring portal; needs the extension",
    tab: {
      // ✓ No keyword search: the full list, our matcher filters.
      urls: (q) => (outside(q, ["pk"]) ? [] : ["https://sjp.gos.pk/all-jobs"]),
      cfg: { link: "sjp\\.gos\\.pk/all-jobs/[a-z0-9-]+", title: "h3", company: "span.text-primary", location: "x-none" },
    },
  }),
  tabBoard({
    id: "beoe",
    name: "Bureau of Emigration (foreign jobs)",
    region: "pk",
    kind: "official overseas job demands for Pakistanis (mostly Gulf); needs the extension",
    tab: {
      // ✓ Employer = the licensed overseas employment promoter.
      urls: () => ["https://beoe.gov.pk/foreign-jobs", "https://beoe.gov.pk/foreign-jobs?page=2"],
      cfg: { link: "beoe\\.gov\\.pk/foreign-jobs/\\d+/\\d+/", title: "td:first-child a", company: "td:nth-child(7)", location: "td:nth-child(4)" },
    },
  }),
  tabBoard({
    id: "unjobs",
    name: "UNjobs Pakistan",
    region: "pk",
    kind: "UN & international NGO vacancies in Pakistan; needs the extension",
    tab: {
      urls: (q) => (outside(q, ["pk"]) ? [] : ["https://unjobs.org/duty_stations/pakistan", "https://unjobs.org/duty_stations/pakistan/2"]),
      cfg: { link: "unjobs\\.org/vacancies/\\d+", companyFallback: "UN / international organisation" },
    },
  }),
  tabBoard({
    id: "impactpool",
    name: "Impactpool Pakistan",
    region: "pk",
    kind: "UN, EU & NGO jobs in Pakistan; needs the extension",
    tab: {
      urls: (q) => (outside(q, ["pk"]) ? [] : ["https://www.impactpool.org/countries/Pakistan"]),
      cfg: { link: "impactpool\\.org/jobs/\\d+", company: "h3 + .ip-layout > .ip-typography", location: "h3 + .ip-layout .ip-layout > .ip-typography" },
    },
  }),
  tabBoard({
    id: "dubizzle",
    name: "Dubizzle Jobs",
    region: "gulf",
    kind: "UAE classifieds, jobs section; needs the extension",
    tab: {
      // ✓ UAE locations only.
      urls: (q) => {
        if (sub(q.location) !== "ae") return [];
        const host = /abu dhabi/i.test(q.location) ? "abudhabi" : /sharjah/i.test(q.location) ? "sharjah" : "dubai";
        return terms(q).map((k) => `https://${host}.dubizzle.com/jobs/search/?keywords=${enc(k)}`);
      },
      cfg: { link: "dubizzle\\.com/jobs/[^/]+/[^/]+/\\d{4}/" },
    },
  }),
  tabBoard({
    id: "naukri",
    name: "Naukri.com",
    region: "global",
    kind: "India's largest board; needs the extension",
    tab: {
      // India only. Link shape from naukri.com job pages (its bot wall blocks automated checks).
      urls: (q) => (sub(q.location) !== "in" ? [] : terms(q).map((k) => `https://www.naukri.com/${slug(k)}-jobs${city(q) && city(q) !== "india" ? `-in-${city(q)}` : ""}`)),
      cfg: { link: "naukri\\.com/job-listings-" },
      signIn: "https://www.naukri.com/nlogin/login",
    },
  }),
  tabBoard({
    id: "wuzzuf",
    name: "Wuzzuf",
    region: "global",
    kind: "Egypt & Saudi Arabia; needs the extension",
    tab: {
      // ✓
      urls: (q) => (!["eg", "sa"].includes(sub(q.location) ?? "") ? [] : terms(q).map((k) => `https://wuzzuf.net/search/jobs/?q=${enc(k)}`)),
      cfg: { link: "wuzzuf\\.net/jobs/p/", company: "h2 + div > a", location: "h2 + div > span" },
    },
  }),
  tabBoard({
    id: "monster",
    name: "Monster",
    region: "global",
    kind: "US; needs the extension",
    tab: {
      // ✓
      urls: (q) => (outside(q, ["us"]) ? [] : terms(q).map((k) => `https://www.monster.com/jobs/search?q=${enc(k)}&where=${enc(where(q) || (q.remoteOnly ? "Remote" : ""))}`)),
      cfg: { link: "monster\\.com/job-openings/", title: "[data-testid=jobTitle]", company: "[data-testid=company]", location: "[data-testid=jobDetailLocation]" },
    },
  }),
  tabBoard({
    id: "snagajob",
    name: "Snagajob",
    region: "global",
    kind: "US hourly & part-time; needs the extension",
    tab: {
      // ✓
      urls: (q) => (outside(q, ["us"]) || q.remoteOnly ? [] : terms(q).map((k) => `https://www.snagajob.com/search?q=${enc(k)}${where(q) ? `&w=${enc(where(q))}` : ""}`)),
      cfg: { link: "snagajob\\.com/jobs/\\d+", title: "[data-snagtag=job-title]", company: "[data-snagtag=company-name]" },
    },
  }),
  tabBoard({
    id: "jora",
    name: "Jora",
    region: "global",
    kind: "Australia (SEEK group aggregator); needs the extension",
    tab: {
      // ✓ Australia only: its other country sites now redirect to au.jora.com or have closed (checked Nov 2026).
      urls: (q) => (sub(q.location) !== "au" ? [] : terms(q).map((k) => `https://au.jora.com/j?q=${enc(k)}${city(q) && city(q) !== "australia" ? `&l=${enc(where(q))}` : ""}`)),
      cfg: { link: "jora\\.com/job/" },
    },
  }),
  tabBoard({
    id: "seek",
    name: "SEEK",
    region: "global",
    kind: "Australia & New Zealand's largest board; needs the extension",
    tab: {
      // AU / NZ only. Link shape from seek job pages (bot wall blocks automated checks).
      urls: (q) => {
        const c = sub(q.location);
        if (c !== "au" && c !== "nz") return [];
        return terms(q).map((k) => `https://www.seek.${c === "nz" ? "co.nz" : "com.au"}/${slug(k)}-jobs${city(q) && !/australia|new-zealand/.test(city(q)) ? `/in-${city(q)}` : ""}`);
      },
      cfg: { link: "seek\\.(com\\.au|co\\.nz)/job/\\d+" },
    },
  }),
  tabBoard({
    id: "totaljobs",
    name: "Totaljobs",
    region: "global",
    kind: "UK; needs the extension",
    tab: {
      // UK only. Link shape from totaljobs job pages (bot wall blocks automated checks).
      urls: (q) => (sub(q.location) !== "uk" ? [] : terms(q).map((k) => `https://www.totaljobs.com/jobs/${slug(k)}${city(q) && !/^(uk|united-kingdom|england)$/.test(city(q)) ? `/in-${city(q)}` : ""}`)),
      cfg: { link: "totaljobs\\.com/job/" },
    },
  }),
  tabBoard({
    id: "stepstone",
    name: "StepStone",
    region: "global",
    kind: "Germany; needs the extension",
    tab: {
      // Germany only. Link shape from stepstone job pages (bot wall blocks automated checks).
      urls: (q) => (sub(q.location) !== "de" ? [] : terms(q).map((k) => `https://www.stepstone.de/jobs/${slug(k)}${city(q) && !/^(germany|deutschland)$/.test(city(q)) ? `/in-${city(q)}` : ""}`)),
      cfg: { link: "stepstone\\.de/stellenangebote--" },
    },
  }),
  tabBoard({
    id: "jobsdb",
    name: "JobsDB",
    region: "global",
    kind: "Hong Kong & Thailand; needs the extension",
    tab: {
      // ✓ link shape (Cloudflare check on some loads).
      urls: (q) => {
        const host = sub(q.location) === "hk" ? "hk" : /thailand|bangkok/i.test(q.location) ? "th" : "";
        return host ? terms(q).map((k) => `https://${host}.jobsdb.com/${slug(k)}-jobs`) : [];
      },
      cfg: { link: "jobsdb\\.com/job/\\d+" },
    },
  }),
  tabBoard({
    id: "linkedin-signed-in",
    name: "LinkedIn (signed in)",
    region: "global",
    kind: "your signed-in LinkedIn; off until you turn it on in the extension",
    tab: {
      urls: (q) => terms(q).map((k) => `https://www.linkedin.com/jobs/search/?${new URLSearchParams({ keywords: k, location: where(q) || (q.remoteOnly ? "Worldwide" : ""), f_TPR: `r${Math.max(1, q.maxAgeDays) * 86400}`, ...(q.remoteOnly ? { f_WT: "2" } : {}) })}`),
      cfg: {
        link: "linkedin\\.com/jobs/(view|search/\\?currentJobId=)",
        company: ".artdeco-entity-lockup__subtitle, .job-card-container__primary-description, .job-card-container__company-name",
        location: ".job-card-container__metadata-wrapper li, .artdeco-entity-lockup__caption",
      },
      signIn: "https://www.linkedin.com/login",
      loginHelps: true,
    },
  }),
];
