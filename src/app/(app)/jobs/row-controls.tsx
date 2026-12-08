"use client";

import { ActionForm } from "@/components/ui/action-form";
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

/** Tick or untick every row's checkbox in the bulk form. */
export function SelectAll() {
  return (
    <Checkbox
      aria-label="Select all jobs on this page"
      onChange={(e) => document.querySelectorAll<HTMLInputElement>('input[form="bulk"][name="jobId"]').forEach((c) => (c.checked = e.currentTarget.checked))}
    />
  );
}
