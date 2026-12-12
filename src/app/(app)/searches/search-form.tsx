"use client";

import { useRef, useState } from "react";
import { ActionForm, SubmitButton } from "@/components/ui/action-form";
import { Button } from "@/components/ui/button";
import { Checkbox, Field, Input, Select } from "@/components/ui/input";
import { saveSearch } from "@/app/actions/searches";
import { REGIONS, type Region } from "@/lib/sources/types";
import { EXPERIENCE } from "@/lib/scoring/rules";

export interface SearchValues {
  id?: number;
  name: string;
  keywords: string;
  location: string;
  remoteOnly: boolean;
  includeRemote: boolean;
  experience: string;
  jobType: string;
  sources: string[];
  excludeKeywords: string;
  maxAgeDays: number;
  active: boolean;
}

// Pakistan first: new searches start in Pakistan with the Pakistani boards ticked.
const EMPTY: SearchValues = { name: "", keywords: "", location: "Pakistan", remoteOnly: false, includeRemote: true, experience: "any", jobType: "any", sources: [], excludeKeywords: "", maxAgeDays: 14, active: true };

const PRESETS: { label: string; v: Partial<SearchValues> }[] = [
  { label: "Software jobs (Lahore)", v: { name: "Software jobs Lahore", keywords: "software engineer, web developer, full stack developer, react developer", location: "Lahore, Pakistan", jobType: "fulltime", excludeKeywords: "senior, lead, manager" } },
  { label: "Software jobs (Karachi or remote)", v: { name: "Software jobs Karachi or remote", keywords: "software engineer, web developer, full stack developer", location: "Karachi", includeRemote: true, jobType: "fulltime" } },
  { label: "Software jobs (Islamabad)", v: { name: "Software jobs Islamabad", keywords: "software engineer, web developer, full stack developer", location: "Islamabad, Pakistan", jobType: "fulltime" } },
  { label: "Internships (Pakistan)", v: { name: "Internships Pakistan", keywords: "intern, internship, trainee", jobType: "internship", maxAgeDays: 21 } },
  { label: "Government jobs", v: { name: "Government jobs", keywords: "officer, assistant, computer operator, lecturer", maxAgeDays: 30 } },
  { label: "NGO & UN jobs", v: { name: "NGO & UN jobs", keywords: "program officer, project officer, monitoring evaluation, field officer", maxAgeDays: 30 } },
  { label: "Remote from Pakistan", v: { name: "Remote from Pakistan", keywords: "react developer, backend engineer, full stack developer", location: "", remoteOnly: true, jobType: "fulltime" } },
];

const QUICK: { label: string; regions?: Region[]; all?: boolean }[] = [
  { label: "Pakistan + Remote", regions: ["pk", "remote"] },
  { label: "Pakistan only", regions: ["pk"] },
  { label: "Remote only", regions: ["remote"] },
  { label: "Pakistan + Remote + company pages", regions: ["pk", "remote", "ats"] },
  { label: "All boards", all: true },
  { label: "Clear", all: false },
];

/** `experience`: the level from the profile's years of experience, preselected on new searches. */
export function SearchForm({ sources, initial, onDone, experience = "any" }: { sources: { id: string; name: string; kind: string; region: Region; ext: boolean }[]; initial?: SearchValues; onDone?: () => void; experience?: string }) {
  const blank: SearchValues = { ...EMPTY, experience, sources: sources.filter((s) => s.region === "pk").map((s) => s.id) };
  const [v, setV] = useState<SearchValues>(initial ?? blank);
  // Remount uncontrolled inputs when a preset is applied.
  const [rev, setRev] = useState(0);
  // Unique per form: the new-search form and every row's edit form are on one page.
  const uid = `${v.id ?? "new"}-${rev}`;
  // Checkboxes stay uncontrolled (form reset + FormData keep working); quick picks flip them directly.
  const box = useRef<HTMLDivElement>(null);
  const tick = (want: (r: Region) => boolean | undefined) =>
    box.current?.querySelectorAll<HTMLInputElement>('input[name="sources"]').forEach((el) => {
      const w = want(el.dataset.region as Region);
      if (w !== undefined) el.checked = w;
    });
  const apply = (p: Partial<SearchValues>) => {
    // "Remote from Pakistan" spans every board; the rest stay on the Pakistani ones.
    setV({ ...blank, ...(p.remoteOnly ? { sources: [] } : {}), ...p });
    setRev((r) => r + 1);
  };
  return (
    <div className="space-y-3">
      {!initial ? (
        <div className="flex flex-wrap gap-1.5">
          <span className="self-center text-2xs text-subtle">Presets:</span>
          {PRESETS.map((p) => (
            <Button key={p.label} size="xs" variant="ghost" onClick={() => apply(p.v)}>
              {p.label}
            </Button>
          ))}
        </div>
      ) : null}
      <ActionForm key={rev} action={saveSearch} className="grid gap-3 sm:grid-cols-2" resetOnSuccess={!initial} onResult={(r) => r.ok && onDone?.()}>
        {v.id ? <input type="hidden" name="id" value={v.id} /> : null}
        <Field label="Name" htmlFor={`name-${uid}`}>
          <Input id={`name-${uid}`} name="name" defaultValue={v.name} required maxLength={120} />
        </Field>
        <Field label="Keywords" hint="Comma = alternatives: “react developer, frontend engineer”" htmlFor={`kw-${uid}`}>
          <Input id={`kw-${uid}`} name="keywords" defaultValue={v.keywords} required maxLength={300} />
        </Field>
        <Field label="Location" hint="A city (only that city) or “Pakistan” (whole country); empty = anywhere" htmlFor={`loc-${uid}`}>
          <Input id={`loc-${uid}`} name="location" defaultValue={v.location} maxLength={120} />
        </Field>
        <Field label="Remote jobs" htmlFor={`rm-${uid}`}>
          <Select id={`rm-${uid}`} name="remote" defaultValue={v.remoteOnly ? "only" : v.includeRemote ? "include" : "exclude"}>
            <option value="include">Location or remote</option>
            <option value="only">Remote only</option>
            <option value="exclude">Location only, no remote</option>
          </Select>
        </Field>
        <Field label="Your experience" hint="Jobs above your level (Senior, Lead, “5+ years”) are never shown" htmlFor={`xp-${uid}`}>
          <Select id={`xp-${uid}`} name="experience" defaultValue={v.experience}>
            {Object.entries(EXPERIENCE).map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Job type" htmlFor={`jt-${uid}`}>
          <Select id={`jt-${uid}`} name="jobType" defaultValue={v.jobType}>
            <option value="any">Any</option>
            <option value="internship">Internship</option>
            <option value="fulltime">Full-time</option>
            <option value="parttime">Part-time</option>
            <option value="contract">Contract</option>
          </Select>
        </Field>
        <Field label="Exclude keywords" hint="Comma separated; a job whose title has any scores 0 and goes to the bottom" htmlFor={`ex-${uid}`}>
          <Input id={`ex-${uid}`} name="excludeKeywords" defaultValue={v.excludeKeywords} maxLength={500} />
        </Field>
        <Field label="Max age (days)" htmlFor={`age-${uid}`}>
          <Input id={`age-${uid}`} name="maxAgeDays" type="number" min={1} max={90} defaultValue={v.maxAgeDays} />
        </Field>
        <fieldset className="sm:col-span-2">
          <legend className="mb-1.5 text-xs font-medium text-muted">Sources (none checked = all {sources.length}; “ext” = searched by the Jobingo extension)</legend>
          <div className="mb-2 flex flex-wrap gap-1.5">
            <span className="self-center text-2xs text-subtle">Select:</span>
            {QUICK.map((q) => (
              <Button key={q.label} size="xs" variant="ghost" onClick={() => tick((r) => q.regions?.includes(r) ?? q.all)}>
                {q.label}
              </Button>
            ))}
          </div>
          <div ref={box} className="space-y-3">
            {(Object.keys(REGIONS) as Region[]).map((r) => {
              const group = sources.filter((s) => s.region === r);
              return group.length ? (
                <div key={r}>
                  <p className="mb-1 flex items-center gap-2 text-2xs font-semibold uppercase tracking-wide text-subtle">
                    {REGIONS[r]}
                    <button type="button" className="font-normal normal-case text-accent hover:underline" onClick={() => tick((g) => (g === r ? true : undefined))}>
                      all
                    </button>
                    <button type="button" className="font-normal normal-case text-accent hover:underline" onClick={() => tick((g) => (g === r ? false : undefined))}>
                      none
                    </button>
                  </p>
                  <div className="grid gap-1.5 sm:grid-cols-3">
                    {group.map((s) => (
                      <label key={s.id} className="flex items-start gap-2 text-[13px]" title={s.kind}>
                        <Checkbox name="sources" value={s.id} data-region={r}defaultChecked={v.sources.includes(s.id)} className="mt-0.5" />
                        <span>
                          {s.name}
                          {s.ext ? <span className="ml-1 rounded border border-border px-1 text-[10px] text-subtle">ext</span> : null}
                        </span>
                      </label>
                    ))}
                  </div>
                </div>
              ) : null;
            })}
          </div>
        </fieldset>
        <div className="flex flex-wrap items-center gap-4 sm:col-span-2">
          <label className="flex items-center gap-2 text-[13px]">
            <Checkbox name="active" defaultChecked={v.active} /> Active (runs every 6h)
          </label>
          <SubmitButton className="ml-auto" pendingLabel="Saving…">
            {v.id ? "Save changes" : "Create search"}
          </SubmitButton>
        </div>
      </ActionForm>
    </div>
  );
}
