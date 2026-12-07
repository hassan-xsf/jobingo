"use client";

import { Sparkles, ExternalLink } from "lucide-react";
import { useExtension } from "@/components/extension";
import { buttonClass, type ButtonSize, type ButtonVariant } from "@/components/ui/button";

/** One click: opens the apply page and the extension fills it. Without the extension it is a plain link to the page. */
export function ApplyButton({ jobId, url, variant = "secondary", size = "xs" }: { jobId: number; url: string; variant?: ButtonVariant; size?: ButtonSize }) {
  const ext = useExtension();
  if (ext.status === "connected")
    return (
      <button type="button" onClick={() => ext.apply(jobId, url)} className={buttonClass(variant, size)} title="Opens the apply page and fills it with your profile and CV. You click Submit.">
        <Sparkles /> Auto apply
      </button>
    );
  return (
    <a href={url} target="_blank" rel="noreferrer" className={buttonClass(variant, size)} title="Install and sign in to the Jobingo extension to fill the form for you">
      Apply <ExternalLink />
    </a>
  );
}
