"use client";

import { ActionForm, SubmitButton } from "@/components/ui/action-form";
import { deleteSearch, runSearchNow, toggleSearch } from "@/app/actions/searches";

export function SearchRowActions({ id, active }: { id: number; active: boolean }) {
  return (
    <div className="flex flex-col items-end gap-1.5">
      <div className="flex gap-1.5">
        <ActionForm action={toggleSearch} showMessage={false}>
          <input type="hidden" name="id" value={id} />
          <input type="hidden" name="active" value={String(!active)} />
          <SubmitButton variant="ghost" size="xs">
            {active ? "Pause" : "Resume"}
          </SubmitButton>
        </ActionForm>
        <ActionForm action={deleteSearch} confirm="Delete this search? Jobs it found stay in your list." showMessage={false}>
          <input type="hidden" name="id" value={id} />
          <SubmitButton variant="danger" size="xs">
            Delete
          </SubmitButton>
        </ActionForm>
      </div>
      <ActionForm action={runSearchNow} className="flex max-w-md flex-col items-end gap-1" messageClassName="text-right">
        <input type="hidden" name="id" value={id} />
        <SubmitButton size="xs" pendingLabel="Searching all sources… (up to 2 min)">
          Run now
        </SubmitButton>
      </ActionForm>
    </div>
  );
}
