"use client";

import Link from "next/link";
import { ActionForm, SubmitButton } from "@/components/ui/action-form";
import { buttonClass } from "@/components/ui/button";
import { Select, Textarea } from "@/components/ui/input";
import { autoApplyAction, draftEmailAction, findContactsAction, saveJobNotes, setJobCv, setJobStatus } from "@/app/actions/jobs";

const STATUS_BUTTONS = [
  { status: "saved", label: "Save" },
  { status: "applied", label: "Applied" },
  { status: "responded", label: "Got a response" },
  { status: "interview", label: "Interview" },
  { status: "offer", label: "Offer" },
  { status: "accepted", label: "Accepted" },
  { status: "rejected", label: "Rejected" },
  { status: "hidden", label: "Hide" },
  { status: "new", label: "Reset" },
];

export function JobStatusButtons({ jobId, status }: { jobId: number; status: string }) {
  return (
    <ActionForm action={setJobStatus} className="flex flex-wrap items-center gap-1.5">
      <input type="hidden" name="jobId" value={jobId} />
      {STATUS_BUTTONS.filter((b) => b.status !== status).map((b) => (
        <SubmitButton key={b.status} name="status" value={b.status} variant={b.status === "hidden" || b.status === "rejected" ? "ghost" : "secondary"} size="xs">
          {b.label}
        </SubmitButton>
      ))}
    </ActionForm>
  );
}

export function JobCvPicker({ jobId, cvId, cvs }: { jobId: number; cvId: number | null; cvs: { id: number; label: string }[] }) {
  return (
    <ActionForm action={setJobCv} className="flex items-center gap-2">
      <input type="hidden" name="jobId" value={jobId} />
      <Select name="cvId" defaultValue={cvId ?? ""} aria-label="CV" className="flex-1">
        <option value="">(none picked)</option>
        {cvs.map((c) => (
          <option key={c.id} value={c.id}>
            {c.label}
          </option>
        ))}
      </Select>
      <SubmitButton size="sm" variant="secondary">
        Use
      </SubmitButton>
    </ActionForm>
  );
}

export function JobNotes({ jobId, notes }: { jobId: number; notes: string }) {
  return (
    <ActionForm action={saveJobNotes} className="space-y-2">
      <input type="hidden" name="jobId" value={jobId} />
      <Textarea name="notes" defaultValue={notes} maxLength={5000} aria-label="Notes" />
      <SubmitButton size="xs" variant="secondary">
        Save notes
      </SubmitButton>
    </ActionForm>
  );
}

/** Contacts → email → auto-apply. `only="email"` renders just the draft button (per-contact rows). */
export function JobActions({ jobId, only, contactId, label, coldEmail = true, autoApply = false }: { jobId: number; only?: "email"; contactId?: number; label?: string; coldEmail?: boolean; autoApply?: boolean }) {
  const email = (
    <ActionForm action={draftEmailAction} className="space-y-1">
      <input type="hidden" name="jobId" value={jobId} />
      {contactId ? <input type="hidden" name="contactId" value={contactId} /> : null}
      <SubmitButton size="xs" variant={only ? "ghost" : "secondary"} pendingLabel="Writing…">
        {label ?? "Draft cold email"}
      </SubmitButton>
    </ActionForm>
  );
  if (only === "email") return email;
  return (
    <>
      {coldEmail ? (
        <>
          <ActionForm action={findContactsAction} className="space-y-1">
            <input type="hidden" name="jobId" value={jobId} />
            <SubmitButton size="xs" variant="secondary" pendingLabel="Searching…">
              Find contacts
            </SubmitButton>
            <p className="text-2xs text-subtle">Recruiters and managers from public search and the company site.</p>
          </ActionForm>
          {email}
        </>
      ) : null}
      {autoApply ? (
        <ActionForm action={autoApplyAction} confirm="Fill and submit this application with your profile and picked CV? With DRY_RUN on it only fills and screenshots." className="space-y-1">
          <input type="hidden" name="jobId" value={jobId} />
          <SubmitButton size="xs" variant="primary" pendingLabel="Applying… (browser running)">
            Auto-apply
          </SubmitButton>
          <p className="text-2xs text-subtle">The server fills and submits this form (no captcha forms only).</p>
        </ActionForm>
      ) : (
        <div className="space-y-1">
          <Link href="/extension" className={buttonClass("secondary", "xs")}>
            Fill with the extension
          </Link>
          <p className="text-2xs text-subtle">Server auto-apply only handles Greenhouse, Lever and Ashby forms. The extension fills this one in your browser; you click Submit.</p>
        </div>
      )}
    </>
  );
}
