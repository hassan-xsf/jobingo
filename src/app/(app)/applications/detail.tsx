"use client";

import { useRef } from "react";
import { useExtension } from "@/components/extension";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { ActionForm, SubmitButton } from "@/components/ui/action-form";
import { deleteApplication } from "@/app/actions/applications";

export interface DetailProps {
  id: number;
  jobId: number | null;
  status: string;
  title: string;
  error: string | null;
  url: string | null;
  hasScreenshot: boolean;
  fields: { label: string; value: string; source: string }[];
}

/** "Details" button + dialog: filled fields (with where each value came from) and the screenshot. */
export function ApplicationDetail({ id, jobId, status, title, error, url, hasScreenshot, fields }: DetailProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const ext = useExtension();
  // A skipped or failed attempt is finished in the extension: open the form and let it fill what it can.
  const retry = (status === "skipped" || status === "failed") && url && jobId && ext.status === "connected";
  return (
    <>
      {retry ? (
        <Button size="xs" variant="secondary" onClick={() => ext.apply(jobId, url)} title="Opens the form in a new tab and fills it. You review and click Submit.">
          Open &amp; fill
        </Button>
      ) : null}
      <Button size="xs" variant="ghost" onClick={() => ref.current?.showModal()}>
        Details
      </Button>
      <Dialog ref={ref} title={title} description={url ? <a href={url} target="_blank" rel="noreferrer" className="break-all hover:text-fg">{url}</a> : null} className="w-[min(900px,calc(100vw-2rem))]">
        <div className="max-h-[70vh] space-y-4 overflow-y-auto text-left">
          {error ? <p className="rounded-md border border-tone-red/30 bg-tone-red/10 px-3 py-2 text-xs text-tone-red">{error}</p> : null}
          {fields.length ? (
            <table className="w-full text-xs">
              <thead className="text-left text-2xs uppercase tracking-wider text-subtle">
                <tr>
                  <th className="py-1 pr-2 font-medium">Question</th>
                  <th className="py-1 pr-2 font-medium">Answer</th>
                  <th className="py-1 font-medium">From</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border align-top">
                {fields.map((f, i) => (
                  <tr key={i}>
                    <td className="py-1.5 pr-2 text-muted">{f.label}</td>
                    <td className="whitespace-pre-wrap py-1.5 pr-2">{f.value}</td>
                    <td className="py-1.5 font-mono text-2xs uppercase text-subtle">{f.source}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="text-xs text-muted">No field details were recorded.</p>
          )}
          {hasScreenshot ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={`/applications/${id}/screenshot`} alt={`Screenshot of the filled form for ${title}`} loading="lazy" className="w-full rounded border border-border" />
          ) : null}
          <ActionForm action={deleteApplication} confirm="Delete this application record? The job itself stays in your list." className="flex justify-end">
            <input type="hidden" name="id" value={id} />
            <SubmitButton variant="danger" size="sm">
              Delete record
            </SubmitButton>
          </ActionForm>
        </div>
      </Dialog>
    </>
  );
}
