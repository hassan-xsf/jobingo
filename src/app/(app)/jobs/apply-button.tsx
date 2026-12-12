"use client";

import { useRef, useState } from "react";
import { Sparkles, ExternalLink } from "lucide-react";
import { confirmManualApply, startManualApply } from "@/app/actions/jobs";
import { useExtension } from "@/components/extension";
import { Button, buttonClass, type ButtonSize, type ButtonVariant } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";

/**
 * One click: opens the apply page and the extension fills it. Without the extension it opens the page, marks the job
 * "applying", and when the user comes back to this tab asks whether they applied (Yes = applied + a manual application).
 */
export function ApplyButton({ jobId, url, title, company, variant = "secondary", size = "xs" }: { jobId: number; url: string; title: string; company: string; variant?: ButtonVariant; size?: ButtonSize }) {
  const ext = useExtension();
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  if (ext.status === "connected")
    return (
      <button type="button" onClick={() => ext.apply(jobId, url)} className={buttonClass(variant, size)} title="Opens the apply page and fills it with your profile and CV. You click Submit.">
        <Sparkles /> Auto apply
      </button>
    );
  // Ask once the user is back: the new tab takes focus first (blur), then this one regains it (focus).
  const askOnReturn = () => {
    void startManualApply(jobId);
    window.addEventListener(
      "blur",
      () => window.addEventListener("focus", () => dialog.current?.showModal(), { once: true }),
      { once: true },
    );
  };
  return (
    <>
      <a href={url} target="_blank" rel="noreferrer" onClick={askOnReturn} className={buttonClass(variant, size)} title="Opens the apply page. Install the Jobingo extension to have it fill the form for you.">
        Apply <ExternalLink />
      </a>
      <Dialog ref={dialog} title="Did you apply?" description={`${title} at ${company}`}>
        <div className="flex justify-end gap-2">
          <Button size="md" onClick={() => dialog.current?.close()}>
            Not yet
          </Button>
          <Button
            size="md"
            variant="primary"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              await confirmManualApply(jobId);
              setBusy(false);
              dialog.current?.close();
            }}
          >
            Yes, I applied
          </Button>
        </div>
      </Dialog>
    </>
  );
}
