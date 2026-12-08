"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ActionForm, SubmitButton } from "@/components/ui/action-form";
import { Button, buttonClass } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/input";
import { useExtension } from "@/components/extension";
import { deleteSearch, runSearchNow, toggleSearch } from "@/app/actions/searches";

export function SearchRowActions({ id, name, active, jobs }: { id: number; name: string; active: boolean; jobs: number }) {
  return (
    // One button row; Run now's status text wraps onto its own full-width line below (order-last + basis-full).
    <div className="flex w-full flex-wrap items-center justify-end gap-1.5 sm:w-72 sm:shrink-0">
      <ActionForm action={toggleSearch} showMessage={false}>
        <input type="hidden" name="id" value={id} />
        <input type="hidden" name="active" value={String(!active)} />
        <SubmitButton variant="ghost" size="xs">
          {active ? "Pause" : "Resume"}
        </SubmitButton>
      </ActionForm>
      <ActionForm
        action={deleteSearch}
        confirm="Delete this search? The jobs it found stay in your list unless you tick the box."
        confirmFields={
          <label className="flex items-start gap-2 text-sm">
            <Checkbox name="dropJobs" className="mt-0.5" />
            <span>
              Also remove the jobs it found
              <span className="block text-xs text-muted">Applied, interview and the rest of your application history always stay. Jobs another search also matches stay too.</span>
            </span>
          </label>
        }
        showMessage={false}
      >
        <input type="hidden" name="id" value={id} />
        <SubmitButton variant="ghost" size="xs" className="text-tone-red hover:bg-tone-red/10 hover:text-tone-red">
          Delete
        </SubmitButton>
      </ActionForm>
      <Link href={`/jobs?search=${id}`} className={buttonClass("secondary", "xs")}>
        View {jobs} jobs
      </Link>
      <RunNow id={id} name={name} active={active} />
    </div>
  );
}

/** With the extension: run in the user's browser now, every board, live progress. Without: the server's boards. */
function RunNow({ id, name, active }: { id: number; name: string; active: boolean }) {
  const ext = useExtension();
  const router = useRouter();
  const [mine, setMine] = useState(false);
  const [result, setResult] = useState<string | null>(null);

  if (ext.status === "connected") {
    // Any run in the extension shows here, also one started from its popup or in the background.
    const p = ext.progress?.running && ((mine && !result) || !ext.progress.search || ext.progress.search.startsWith(`${name} (`)) ? ext.progress : null;
    const busy = !!p || (mine && !result);
    const other = !p && !!ext.progress?.running;
    return (
      <>
        <Button
          size="xs"
          variant="primary"
          disabled={busy || other || !active}
          title={!active ? "Resume the search first" : other ? "Another search is running in the extension" : undefined}
          onClick={async () => {
            setMine(true);
            setResult(null);
            const text = await ext.run(id);
            setResult(text);
            router.refresh();
          }}
        >
          {busy ? "Searching…" : "Run now"}
        </Button>
        <p className="order-last basis-full text-right text-2xs text-muted" aria-live="polite">
          {busy
            ? `${p?.total ? `${p.done}/${p.total} boards · ${p.found ?? 0} jobs found` : "Starting in your browser…"} · tabs open in a minimized “Jobingo scan” window and close by themselves`
            : (result ?? "Runs in your browser via the extension: a minimized window opens each board in a tab, reads the jobs, then closes")}
        </p>
      </>
    );
  }

  return (
    <ActionForm action={runSearchNow} className="contents" messageClassName="order-last basis-full justify-end text-right">
      <input type="hidden" name="id" value={id} />
      <SubmitButton size="xs" pendingLabel="Searching… (up to 2 min)">
        Run now
      </SubmitButton>
      {ext.status === "missing" ? (
        <Link href="/extension" className="order-last basis-full text-right text-2xs text-accent hover:underline">
          Server boards only · get the extension for all
        </Link>
      ) : null}
    </ActionForm>
  );
}
