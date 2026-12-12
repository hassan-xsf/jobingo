"use client";

import { useRef, useState } from "react";
import { Sparkles, Square } from "lucide-react";
import { applyAllQueue } from "@/app/actions/jobs";
import { useExtension } from "@/components/extension";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import type { JobParams } from "@/lib/jobs-filter";

/** Starts the extension on every job matching the current filter, one after another. */
export function ApplyAllButton({ params }: { params: JobParams }) {
  const ext = useExtension();
  const dialog = useRef<HTMLDialogElement>(null);
  const [jobs, setJobs] = useState<{ jobId: number; url: string }[] | null>(null);
  const [busy, setBusy] = useState(false);

  if (ext.status !== "connected") return null;
  if (ext.queue)
    return (
      <Button variant="danger" size="sm" onClick={ext.stopApply}>
        <Square /> Stop ({ext.queue.total - ext.queue.left}/{ext.queue.total}{ext.queue.skipped ? ` · ${ext.queue.skipped} skipped` : ""})
      </Button>
    );

  const open = async () => {
    setBusy(true);
    setJobs(await applyAllQueue(params).finally(() => setBusy(false)));
    dialog.current?.showModal();
  };
  const start = () => {
    ext.applyAll(jobs!);
    dialog.current?.close();
  };

  return (
    <>
      <Button variant="primary" size="sm" onClick={open} disabled={busy}>
        <Sparkles /> Auto apply all
      </Button>
      <Dialog ref={dialog} title="Auto apply all" description="Works on the jobs in the current filter, best fit first.">
        {jobs?.length ? (
          <div className="space-y-3 text-[13px]">
            <p>
              Opens <b>{jobs.length}</b> job{jobs.length === 1 ? "" : "s"} one at a time (max 100). Each one is opened, filled, <b>submitted</b> and closed on its own, then the next opens. Before each submit the extension shows the answers with a 10-second countdown you can cancel (extension setting "Pause before submit"); while the server runs in dry-run mode it stops at "would submit" and sends nothing. Multi-step forms and anything it can't finish are moved to the Needs attention tab with the reason. Jobs already applied, rejected, hidden or closed are skipped.
            </p>
            <p className="text-xs text-muted">Answers come from your profile and answer bank only, no AI guesses. If a form asks something new, it stops on that tab and asks you; your answer is saved for next time. Skip or Stop at any time.</p>
            <div className="flex justify-end gap-2">
              <Button variant="secondary" size="md" onClick={() => dialog.current?.close()}>
                Cancel
              </Button>
              <Button variant="primary" size="md" onClick={start}>
                Start
              </Button>
            </div>
          </div>
        ) : (
          <p className="text-[13px] text-muted">No jobs to apply to in this filter. New, saved and applying jobs that are still open are the ones it picks (Needs attention ones are left for you).</p>
        )}
      </Dialog>
    </>
  );
}
