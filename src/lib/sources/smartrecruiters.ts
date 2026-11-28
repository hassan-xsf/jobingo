import { searchBoards, toDate, type Board } from "./ats-common";
import type { JobSource, RawJob } from "./types";
import { cached, detectJobType, fetchJson, pLimit, stripHtml } from "./util";

const API = "https://api.smartrecruiters.com/v1/companies";

interface SrPosting {
  id: string;
  name: string;
  releasedDate?: string;
  company?: { identifier?: string; name?: string };
  location?: { fullLocation?: string; city?: string; country?: string; remote?: boolean };
  typeOfEmployment?: { label?: string };
  experienceLevel?: { id?: string };
}

interface SrDetail extends SrPosting {
  applyUrl?: string;
  postingUrl?: string;
  jobAd?: { sections?: Record<string, { title?: string; text?: string }> };
}

function employment(p: SrPosting): string | null {
  const t = p.typeOfEmployment?.label ?? "";
  if (/intern/i.test(t) || p.experienceLevel?.id === "internship") return "internship";
  if (/part/i.test(t)) return "parttime";
  if (/contract|temp/i.test(t)) return "contract";
  if (/full/i.test(t)) return "fulltime";
  return null;
}

export function mapSmartRecruiters(p: SrPosting | SrDetail, b: Board): RawJob {
  const sections = (p as SrDetail).jobAd?.sections ?? {};
  const description = ["companyDescription", "jobDescription", "qualifications", "additionalInformation"]
    .map((k) => sections[k])
    .filter((s) => s?.text)
    .map((s) => `${s!.title ?? ""}\n${stripHtml(s!.text)}`.trim())
    .join("\n\n");
  const location = p.location?.fullLocation ?? [p.location?.city, p.location?.country].filter(Boolean).join(", ");
  const detected = detectJobType(p.name, description);
  const url = (p as SrDetail).postingUrl ?? `https://jobs.smartrecruiters.com/${b.slug}/${p.id}`;
  return {
    source: "smartrecruiters",
    externalId: `${b.slug}:${p.id}`,
    url,
    applyUrl: (p as SrDetail).applyUrl ?? url,
    title: p.name.trim(),
    company: p.company?.name ?? b.name,
    companyDomain: b.domain,
    location,
    remote: !!p.location?.remote || /remote/i.test(location),
    jobType: detected !== "unknown" ? detected : employment(p) ?? "unknown",
    description,
    ats: "smartrecruiters",
    postedAt: toDate(p.releasedDate),
  };
}

export const smartrecruitersSource: JobSource = {
  id: "smartrecruiters",
  region: "ats",
  name: "SmartRecruiters",
  kind: "free, public job-board API",
  async search(q) {
    // Boards can hold thousands of postings, so filter server-side with q= per keyword group.
    const groups = q.keywords.split(",").map((g) => g.trim()).filter(Boolean).slice(0, 3);
    return searchBoards(
      "smartrecruiters",
      q,
      async (b) => {
        const lists = await Promise.all(
          (groups.length ? groups : [""]).map((g) =>
            cached(`sr:${b.slug}:${g.toLowerCase()}`, () =>
              fetchJson<{ content: SrPosting[] }>(`${API}/${encodeURIComponent(b.slug)}/postings?limit=100${g ? `&q=${encodeURIComponent(g)}` : ""}`),
            ),
          ),
        );
        const seen = new Set<string>();
        return lists
          .flatMap((l) => l.content)
          .filter((p) => !seen.has(p.id) && seen.add(p.id))
          .map((p) => mapSmartRecruiters(p, b));
      },
      async (jobs) => {
        const limit = pLimit(4);
        return Promise.all(
          jobs.map((j) =>
            limit(async () => {
              const [slug, id] = j.externalId!.split(":");
              try {
                const d = await cached(`sr:${slug}:${id}`, () => fetchJson<SrDetail>(`${API}/${encodeURIComponent(slug)}/postings/${id}`));
                return mapSmartRecruiters(d, { slug, name: j.company, domain: j.companyDomain ?? null });
              } catch {
                return j;
              }
            }),
          ),
        );
      },
    );
  },
};
