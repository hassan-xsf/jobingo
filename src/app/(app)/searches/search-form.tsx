"use client";

import { useState } from "react";
import { ActionForm, SubmitButton } from "@/components/ui/action-form";
import { Button } from "@/components/ui/button";
import { Checkbox, Field, Input, Select } from "@/components/ui/input";
import { saveSearch } from "@/app/actions/searches";

export interface SearchValues {
  id?: number;
  name: string;
  keywords: string;
  location: string;
  remoteOnly: boolean;
  jobType: string;
  sources: string[];
  excludeKeywords: string;
  maxAgeDays: number;
  active: boolean;
}

const EMPTY: SearchValues = { name: "", keywords: "", location: "", remoteOnly: false, jobType: "any", sources: [], excludeKeywords: "", maxAgeDays: 14, active: true };

const PRESETS: { label: string; v: Partial<SearchValues> }[] = [
  { label: "SWE internships (US)", v: { name: "SWE internships US", keywords: "software engineer intern, software engineering intern, swe intern", location: "United States", jobType: "internship", maxAgeDays: 21, excludeKeywords: "clearance, phd" } },
  { label: "Remote React", v: { name: "Remote React", keywords: "react developer, frontend engineer, front end developer", remoteOnly: true, jobType: "fulltime", excludeKeywords: "senior, staff, principal" } },
  { label: "New grad SWE", v: { name: "New grad SWE", keywords: "new grad software engineer, junior software engineer, entry level software engineer", jobType: "fulltime", maxAgeDays: 14, excludeKeywords: "senior, staff, principal, lead" } },
  { label: "New grad data", v: { name: "New grad data", keywords: "data analyst, junior data scientist, data engineer new grad", jobType: "fulltime", excludeKeywords: "senior, staff, principal" } },
  { label: "Data/ML internships", v: { name: "Data & ML internships", keywords: "data science intern, machine learning intern, data analyst intern", jobType: "internship", maxAgeDays: 21 } },
  { label: "Remote backend", v: { name: "Remote backend", keywords: "backend engineer, node.js developer, python developer", remoteOnly: true, jobType: "any" } },
];

export function SearchForm({ sources, initial, onDone }: { sources: { id: string; name: string; kind: string }[]; initial?: SearchValues; onDone?: () => void }) {
  const [v, setV] = useState<SearchValues>(initial ?? EMPTY);
  // Remount uncontrolled inputs when a preset is applied.
  const [rev, setRev] = useState(0);
  const apply = (p: Partial<SearchValues>) => {
    setV({ ...EMPTY, ...p });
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
        <Field label="Name" htmlFor={`name-${rev}`}>
          <Input id={`name-${rev}`} name="name" defaultValue={v.name} required maxLength={120} />
        </Field>
        <Field label="Keywords" hint="Comma = alternatives: “react developer, frontend engineer”" htmlFor={`kw-${rev}`}>
          <Input id={`kw-${rev}`} name="keywords" defaultValue={v.keywords} required maxLength={300} />
        </Field>
        <Field label="Location" hint="Empty = anywhere" htmlFor={`loc-${rev}`}>
          <Input id={`loc-${rev}`} name="location" defaultValue={v.location} maxLength={120} />
        </Field>
        <Field label="Job type" htmlFor={`jt-${rev}`}>
          <Select id={`jt-${rev}`} name="jobType" defaultValue={v.jobType}>
            <option value="any">Any</option>
            <option value="internship">Internship</option>
            <option value="fulltime">Full-time</option>
            <option value="parttime">Part-time</option>
            <option value="contract">Contract</option>
          </Select>
        </Field>
        <Field label="Exclude keywords" hint="Comma separated; a job mentioning any scores 0" htmlFor={`ex-${rev}`}>
          <Input id={`ex-${rev}`} name="excludeKeywords" defaultValue={v.excludeKeywords} maxLength={500} />
        </Field>
        <Field label="Max age (days)" htmlFor={`age-${rev}`}>
          <Input id={`age-${rev}`} name="maxAgeDays" type="number" min={1} max={90} defaultValue={v.maxAgeDays} />
        </Field>
        <fieldset className="sm:col-span-2">
          <legend className="mb-1.5 text-xs font-medium text-muted">Sources (none checked = all)</legend>
          <div className="grid gap-1.5 sm:grid-cols-3">
            {sources.map((s) => (
              <label key={s.id} className="flex items-start gap-2 text-[13px]">
                <Checkbox name="sources" value={s.id} defaultChecked={v.sources.includes(s.id)} className="mt-0.5" />
                <span>
                  {s.name} <span className="text-2xs text-subtle">{s.kind}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
        <div className="flex flex-wrap items-center gap-4 sm:col-span-2">
          <label className="flex items-center gap-2 text-[13px]">
            <Checkbox name="remoteOnly" defaultChecked={v.remoteOnly} /> Remote only
          </label>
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
