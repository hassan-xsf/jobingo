import { count, desc, eq } from "drizzle-orm";
import Link from "next/link";
import { db, schema } from "@/db";
import { requireUserId } from "@/lib/current-user";
import { SOURCES } from "@/lib/sources";
import { EXPERIENCE, experienceFromYears, type Experience } from "@/lib/scoring/rules";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { EmptyState, Expandable, PageHeader } from "@/components/ui/misc";
import { RelativeTime } from "@/components/ui/relative-time";
import { Pill } from "@/components/ui/status-pill";
import { SearchForm } from "./search-form";
import { SearchRowActions } from "./row-actions";

export const metadata = { title: "Searches" };

export default async function SearchesPage() {
  const userId = await requireUserId();
  const [profile] = await db.select({ facts: schema.profiles.facts }).from(schema.profiles).where(eq(schema.profiles.userId, userId));
  const searches = await db.select().from(schema.searches).where(eq(schema.searches.userId, userId)).orderBy(desc(schema.searches.createdAt));
  const counts = await db
    .select({ searchId: schema.userJobs.searchId, n: count() })
    .from(schema.userJobs)
    .where(eq(schema.userJobs.userId, userId))
    .groupBy(schema.userJobs.searchId);
  const jobCount = new Map(counts.map((c) => [c.searchId, c.n]));
  const sources = SOURCES.map((s) => ({ id: s.id, name: s.name, kind: s.kind, region: s.region, ext: !!s.browserOnly }));
  const sourceName = new Map(sources.map((s) => [s.id, s.name]));

  return (
    <div className="space-y-5">
      <PageHeader title="Searches" description="New jobs from every board reach your searches within minutes, and each search re-runs on every board every 6 hours. New jobs are scored for free; only the best few use your AI key." />

      <Card>
        <CardHeader title="New search" />
        <CardBody>
          <SearchForm sources={sources} experience={experienceFromYears(profile?.facts.yearsExperience)} />
        </CardBody>
      </Card>

      <Card>
        <CardHeader title={`Your searches (${searches.length})`} />
        {searches.length === 0 ? (
          <EmptyState title="No searches yet" description="Pick a preset above or write your own, then hit Run now." />
        ) : (
          <ul className="divide-y divide-border">
            {searches.map((s) => (
              <li key={s.id} className="space-y-2 px-4 py-3">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[13px] font-medium text-fg">{s.name}</span>
                      <Pill tone={s.active ? "green" : "neutral"}>{s.active ? "Active" : "Paused"}</Pill>
                      {s.remoteOnly ? <Pill tone="teal" dot={false}>Remote</Pill> : s.location && s.includeRemote ? <Pill tone="teal" dot={false}>+ remote</Pill> : null}
                      {s.experience !== "any" ? <Pill tone="violet" dot={false}>{EXPERIENCE[s.experience as Experience] ?? s.experience}</Pill> : null}
                      {s.jobType !== "any" ? <Pill tone="sky" dot={false}>{s.jobType}</Pill> : null}
                    </div>
                    <p className="mt-0.5 text-xs text-muted">
                      “{s.keywords}”{s.location ? ` in ${s.location}` : ""} · last {s.maxAgeDays}d
                      {s.excludeKeywords ? ` · excluding ${s.excludeKeywords}` : ""}
                    </p>
                    <p className="mt-0.5 line-clamp-1 text-2xs text-subtle" title={s.sources.map((id) => sourceName.get(id) ?? id).join(", ")}>
                      {s.sources.length ? `${s.sources.length} boards: ${s.sources.map((id) => sourceName.get(id) ?? id).join(", ")}` : "All boards"}
                    </p>
                    <p className="mt-0.5 text-2xs text-subtle">
                      Last run: {s.lastRunAt ? <RelativeTime value={s.lastRunAt} /> : "never"}
                      {s.lastResult ? ` · ${s.lastResult}` : ""}
                    </p>
                  </div>
                  <SearchRowActions id={s.id} name={s.name} active={s.active} jobs={jobCount.get(s.id) ?? 0} />
                </div>
                <Expandable summary="Edit" className="text-xs">
                  <SearchForm
                    sources={sources}
                    initial={{
                      id: s.id,
                      name: s.name,
                      keywords: s.keywords,
                      location: s.location,
                      remoteOnly: s.remoteOnly,
                      includeRemote: s.includeRemote,
                      experience: s.experience,
                      jobType: s.jobType,
                      sources: s.sources,
                      excludeKeywords: s.excludeKeywords,
                      maxAgeDays: s.maxAgeDays,
                      active: s.active,
                    }}
                  />
                </Expandable>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
