"use client";

import { useState, type ReactNode } from "react";
import { SlidersHorizontal } from "lucide-react";
import { cn } from "@/components/cn";
import { ActionForm } from "@/components/ui/action-form";
import { Button } from "@/components/ui/button";
import { Checkbox, Select } from "@/components/ui/input";
import { setJobStatus } from "@/app/actions/jobs";
import { STATUSES, statusLabel } from "@/lib/statuses";

/** Change a job's status in place (Applied → Got a response → Interview → Offer → Accepted, or Rejected). */
export function StatusSelect({ jobId, status }: { jobId: number; status: string }) {
  return (
    <ActionForm action={setJobStatus} showMessage={false}>
      <input type="hidden" name="jobId" value={jobId} />
      <Select name="status" defaultValue={status} aria-label="Status" className="w-40" onChange={(e) => e.currentTarget.form?.requestSubmit()}>
        {STATUSES.map((s) => (
          <option key={s} value={s}>
            {statusLabel(s)}
          </option>
        ))}
      </Select>
    </ActionForm>
  );
}

/** Small screens: the filter form folds behind a "Filters" button. Wider screens always show it. */
export function FiltersToggle({ children, active }: { children: ReactNode; active: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <Button size="sm" className="sm:hidden" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <SlidersHorizontal /> Filters{active ? " (on)" : ""}
      </Button>
      <div className={cn(open ? "mt-2 block" : "hidden", "sm:mt-0 sm:block")}>{children}</div>
    </div>
  );
}

/** Tick or untick every row's checkbox in the bulk form. */
export function SelectAll() {
  return (
    <Checkbox
      aria-label="Select all jobs on this page"
      onChange={(e) => document.querySelectorAll<HTMLInputElement>('input[form="bulk"][name="jobId"]').forEach((c) => (c.checked = e.currentTarget.checked))}
    />
  );
}
