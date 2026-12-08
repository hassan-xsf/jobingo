"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { Trash2 } from "lucide-react";
import { removeJobs, removeJobsCount } from "@/app/actions/jobs";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Checkbox, Select } from "@/components/ui/input";
import type { JobParams } from "@/lib/jobs-filter";

/** Remove the jobs of one search (or the whole current filter) in one go; application history always stays. */
export function RemoveJobsButton({ params, searches }: { params: JobParams; searches: { id: number; name: string }[] }) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const [search, setSearch] = useState(params.search ?? "");
  const [n, setN] = useState<number | null>(null);
  const [dropSearch, setDropSearch] = useState(true);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);

  const recount = async (s: string) => {
    setSearch(s);
    setN(null);
    setN(await removeJobsCount({ ...params, search: s }));
  };
  const open = () => {
    setDone(null);
    dialog.current?.showModal();
    void recount(params.search ?? "");
  };
  const remove = async () => {
    setBusy(true);
    const msg = await removeJobs({ ...params, search }, dropSearch).finally(() => setBusy(false));
    dialog.current?.close();
    setDone(msg);
    // The page was filtered by a search that no longer exists: show the rest of the list.
    if (search && dropSearch && params.search === search) router.push("/jobs");
    else router.refresh();
  };
  const name = searches.find((s) => String(s.id) === search)?.name;

  return (
    <>
      <Button variant="secondary" size="sm" onClick={open}>
        <Trash2 /> Remove jobs
      </Button>
      {done ? <span className="self-center text-xs text-muted" aria-live="polite">{done}</span> : null}
      <Dialog ref={dialog} title="Remove jobs" description="Clears jobs out of your list in one go. Your application history (applied, got a response, interview, offer, accepted, rejected) always stays.">
        <div className="space-y-3 text-[13px]">
          <label className="block space-y-1">
            <span className="text-xs text-muted">Jobs from</span>
            <Select value={search} onChange={(e) => void recount(e.target.value)} aria-label="Jobs from search">
              <option value="">Every search (the current filters)</option>
              {searches.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </Select>
          </label>
          <p>
            {n === null ? "Counting…" : <><b>{n}</b> job{n === 1 ? "" : "s"} will be removed{name ? <> from <b>{name}</b></> : null}.</>}
            {params.q || params.min || params.source || params.remote || params.type || params.days || params.level ? <span className="text-muted"> Your other filters on this page apply too.</span> : null}
          </p>
          {search ? (
            <label className="flex items-start gap-2">
              <Checkbox checked={dropSearch} onChange={(e) => setDropSearch(e.target.checked)} className="mt-0.5" />
              <span>
                Also delete the search &ldquo;{name}&rdquo;
                <span className="block text-xs text-muted">Otherwise its next run finds these jobs again.</span>
              </span>
            </label>
          ) : (
            <p className="text-xs text-muted">Searches that still find these jobs will add them back on their next run. Pick a search above to delete it too.</p>
          )}
          <div className="flex justify-end gap-2">
            <Button variant="secondary" size="md" onClick={() => dialog.current?.close()}>
              Cancel
            </Button>
            <Button variant="danger" size="md" onClick={remove} disabled={busy || !n}>
              {busy ? "Removing…" : `Remove ${n ?? ""}`}
            </Button>
          </div>
        </div>
      </Dialog>
    </>
  );
}
