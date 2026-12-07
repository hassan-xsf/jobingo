/**
 * The generic job-card reader. Runs in two places:
 * - INSIDE a board's rendered page (extension: chrome.scripting.executeScript `func`), so it must be self-contained:
 *   no runtime imports, no outer variables; `doc`/`here` default to the page's own.
 * - On fetched HTML (server and extension: html-boards.ts), with a linkedom document.
 * Finds jobs two ways: schema.org JobPosting JSON-LD, then "cards": every link matching the board's job-URL pattern,
 * widened to the largest ancestor that holds only that one job.
 */
import type { TabCfg } from "./tab-boards";
import type { RawJob } from "./types";
import { detectJobType, detectRemote } from "./util";

export interface TabJob {
  url: string;
  title: string;
  company: string;
  location: string;
  posted: string | null;
  text: string;
}
export type TabResult = { jobs: TabJob[]; state: "ok" | "login" | "challenge" | "empty"; title: string; url: string };

export function extractJobs(cfg: TabCfg, doc: Document = document, here: string = location.href): TabResult {
  const clean = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim();
  const re = new RegExp(cfg.link, "i");
  // Tracking params differ per link to the same job: drop the query when the path alone is a job link.
  const base = (h: string) => {
    try {
      const u = new URL(h, here);
      u.hash = "";
      u.pathname = u.pathname.replace(/;jsessionid=[^/]*/i, "");
      if (re.test(u.origin + u.pathname)) u.search = "";
      return u.href;
    } catch {
      return h;
    }
  };
  const jobs: TabJob[] = [];
  const seen = new Set<string>();
  const push = (j: TabJob) => {
    if (!j.url || !j.title || !j.company || seen.has(j.url)) return;
    seen.add(j.url);
    jobs.push({ ...j, title: j.title.slice(0, 300), company: j.company.slice(0, 200), location: j.location.slice(0, 300), text: j.text.slice(0, 1500) });
  };

  // 1. JSON-LD JobPosting (some boards render one per card, or one for the open job).
  const stack: unknown[] = [];
  for (const s of doc.querySelectorAll('script[type="application/ld+json"]')) {
    try {
      stack.push(JSON.parse(s.textContent ?? ""));
    } catch {
      /* broken blob */
    }
  }
  const listed: { name: string; url: string }[] = [];
  while (stack.length) {
    const o = stack.pop() as Record<string, unknown> | null;
    if (!o || typeof o !== "object") continue;
    if (Array.isArray(o)) {
      stack.push(...o);
      continue;
    }
    for (const k of ["@graph", "itemListElement", "item"]) if (o[k]) stack.push(o[k]);
    const t = o["@type"];
    if (t === "ListItem" && typeof o.name === "string" && typeof o.url === "string") listed.push({ name: clean(o.name), url: base(o.url) });
    if (t !== "JobPosting" && !(Array.isArray(t) && t.includes("JobPosting"))) continue;
    const org = (o.hiringOrganization ?? {}) as { name?: string };
    const loc = ([] as { address?: { addressLocality?: string; addressCountry?: unknown } }[]).concat((o.jobLocation as never) ?? []);
    push({
      url: base(String(o.url ?? here)),
      title: clean(String(o.title ?? "")),
      company: clean(org.name),
      location: loc.map((l) => [l.address?.addressLocality, typeof l.address?.addressCountry === "string" ? l.address.addressCountry : ""].filter(Boolean).join(", ")).join(" / ") || (o.jobLocationType === "TELECOMMUTE" ? "Remote" : ""),
      posted: typeof o.datePosted === "string" ? o.datePosted : null,
      text: clean(String(o.description ?? "").replace(/<[^>]+>/g, " ")),
    });
  }

  // 2. Cards around job links.
  // Absolute href (a fetched document has no base URL, so `a.href` there is the raw attribute).
  const abs = (a: Element) => {
    try {
      return new URL(a.getAttribute("href") ?? "", here).href;
    } catch {
      return "";
    }
  };
  const isJob = (a: Element) => re.test(abs(a));
  const anchors = [...doc.querySelectorAll("a[href]")].filter(isJob) as HTMLAnchorElement[];
  // Every attribute except links/styles: class, data-testid, data-test-name, data-automation, itemprop…
  const hint = (el: Element) => [...el.attributes].filter((x) => !/^(href|src|srcset|style|alt|title)$/.test(x.name)).map((x) => `${x.name}=${x.value}`).join(" ");
  // Under 120 chars: longer text is a whole card, not a field. Titles get 300 (NTS: "Govt. of the Punjab Specialized…").
  const short = (el: Element, max = 120) => {
    // A logo's alt text is the company on some boards (selected with cfg.company "img…").
    let t = clean(el.tagName === "IMG" ? el.getAttribute("alt") : ((el as HTMLElement).innerText ?? el.textContent));
    // Cut-off text ("Growth Executi…"): the title attribute often holds it whole (PakPositions).
    const full = clean(el.getAttribute("title"));
    if (/(…|\.\.\.)$/.test(t) && full.startsWith(t.replace(/(…|\.\.\.)$/, ""))) t = full;
    return t.length > 1 && t.length < max ? t : "";
  };
  const find = (card: Element, sel: string | undefined, rx: RegExp, skip: Element | null, title: string) => {
    if (sel) {
      const el = card.querySelector(sel);
      return el ? short(el).split(" · ")[0] : "";
    }
    for (const el of card.querySelectorAll("*")) {
      if (el === skip || skip?.contains(el) || !rx.test(hint(el))) continue;
      const link = el.closest("a[href]");
      // Never inside the title link or a Save/Apply button. A job link wrapping the whole card (more text than the
      // title plus a badge or two) is fine: company and location live inside it.
      if ((link && isJob(link) && clean(link.textContent).length <= title.length + 20) || el.closest("button")) continue;
      const t = short(el);
      if (t) return t;
    }
    return "";
  };
  const COMPANY = /compan|employer|organi[sz]|\borg\b|-org\b|hiring|recruiter|firm|advertiser|business/i;
  const companyLink = (el: Element) =>
    [...el.querySelectorAll("a[href]")].find((x) => !isJob(x) && short(x) && /\/(company|companies|co|c|employer|cmp|overview|company-profile|startup)s?\/|-cid-\d/i.test(abs(x)));
  const a0 = doc.createElement("i"); // empty: "no company"
  const fromCard = (card: Element, url: string, titleEl: Element | null, title: string) => {
    let company = find(card, cfg.company, COMPANY, titleEl, title);
    if (!company && !cfg.company) company = short(companyLink(card) ?? a0);
    // One company header above several job rows (Wellfound): look a few levels up.
    // Only from a branch with no job links of its own (a header), never from a neighbouring job's card.
    const lonely = (up: Element, el: Element) => {
      let b = el;
      while (b.parentElement && b.parentElement !== up) b = b.parentElement;
      return !isJob(b) && ![...b.querySelectorAll("a[href]")].some(isJob);
    };
    for (let up = card.parentElement, i = 0; !company && !cfg.company && up && up !== doc.body && i < 5; up = up.parentElement, i++) {
      const co = [...up.querySelectorAll("*")].find((el) => !card.contains(el) && short(el) && (COMPANY.test(hint(el)) || companyLink(el.parentElement ?? el) === el) && lonely(up, el));
      if (co) company = short(co);
    }
    if (company === title) company = "";
    // Newspaper-ad boards name the employer only in the title: "Manager Jobs in National Bank of Pakistan November 2026",
    // "NUML University Islamabad Jobs November 2026 …".
    if (!company && cfg.companyFromTitle)
      company =
        /\bjobs?\s+(?:in|at)\s+(.+?)\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+\d{4}/i.exec(title)?.[1] ??
        /^(.+?)\s+(?:jobs|vacancies|careers|recruitments?)\b/i.exec(title)?.[1] ??
        "";
    company ||= cfg.companyFallback ?? "";
    // "Senior Finance Manager KARIM IMPEX": company inside the title link (Mansab).
    if (company && title.endsWith(` ${company}`)) title = title.slice(0, -company.length).trim();
    // React renders dateTime; linkedom keeps that case and no attribute selector matches it, so read both.
    const stamp = [...card.querySelectorAll("time")].map((t) => t.getAttribute("datetime") ?? t.getAttribute("dateTime")).find(Boolean) ?? null;
    push({
      url,
      title,
      company: company.replace(/\s+\d\.\d\s*★?$/, "").replace(/^(jobs at|by)\s+/i, "").replace(/[\s\-–|•·,]+$/, ""), // "Booz Allen 3.9" (rating), "Jobs at Acme", "by Acme", "Acme -"
      location: find(card, cfg.location, /locat|\bloc\b|city|address|region/i, titleEl, title).replace(/^(location:?|in)\s+/i, "").replace(/[\s\-–|•·,]+$/, ""), // screen-reader label, "in Lahore", trailing "•"
      posted: stamp,
      text: clean((card as HTMLElement).innerText ?? card.textContent),
    });
  };
  for (const a of anchors) {
    const url = base(abs(a));
    if (seen.has(url)) continue;
    let card: Element = a;
    while (card.parentElement && card.parentElement !== doc.body) {
      const p = card.parentElement;
      const urls = new Set([...p.querySelectorAll("a[href]")].filter(isJob).map((x) => base(abs(x))));
      if (urls.size > 1) break;
      card = p;
    }
    // The job link's own text is the title on most boards; logo links are empty, so take the longest.
    const same = [...card.querySelectorAll("a[href]")].filter((x) => base(abs(x)) === url);
    const linkText = same.map((x) => short(x, 300)).sort((x, y) => y.length - x.length)[0] ?? "";
    const labelled = a.getAttribute("aria-labelledby") ? doc.getElementById(a.getAttribute("aria-labelledby")!.split(" ")[0]) : null;
    const titleEl = cfg.title ? card.querySelector(cfg.title) : labelled;
    // A job link wrapping the whole card (OLX, Job Bank): its heading is the title, not all its text.
    const head = same.map((x) => x.querySelector("h1,h2,h3,h4")).find(Boolean);
    const title = (titleEl && short(titleEl, 300)) || (head && short(head, 300)) || linkText || short(card.querySelector("h1,h2,h3,h4,[class*=title i]") ?? a, 300);
    fromCard(card, url, titleEl, title);
  }
  // Cards without job links (ZipRecruiter): JSON-LD ItemList gives name + url; find the card showing that name.
  if (listed.length) {
    const cards = [...doc.querySelectorAll(cfg.card ?? "article, li, [data-testid*=job i]")];
    for (const it of listed) {
      if (seen.has(it.url)) continue;
      const card = cards.filter((c) => clean((c as HTMLElement).innerText ?? c.textContent).includes(it.name)).sort((x, y) => (x.textContent ?? "").length - (y.textContent ?? "").length)[0];
      if (card) fromCard(card, it.url, null, it.name);
    }
  }

  const pageTitle = doc.title;
  const path = new URL(here).pathname;
  const login = !!doc.querySelector('input[type="password"]') || /\/(login|signin|sign-in|authwall|auth|account\/login)\b/i.test(path);
  const challenge = /just a moment|attention required|access denied|security check|verify you are human|captcha/i.test(pageTitle);
  return { jobs, state: jobs.length ? "ok" : challenge ? "challenge" : login ? "login" : "empty", title: pageTitle, url: here };
}

/** A card as a stored job. */
export function cardToJob(source: string, j: TabJob): RawJob {
  const posted = j.posted ? new Date(j.posted) : null;
  return {
    source,
    externalId: j.url,
    url: j.url,
    applyUrl: j.url,
    title: j.title,
    company: j.company,
    location: j.location,
    remote: detectRemote(j.location, `${j.title} ${j.text}`),
    jobType: detectJobType(j.title, j.text),
    description: j.text,
    ats: "other",
    postedAt: posted && !Number.isNaN(posted.getTime()) ? posted : null,
  };
}
