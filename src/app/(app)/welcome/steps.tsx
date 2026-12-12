"use client";

import { useRouter } from "next/navigation";
import type { ComponentProps } from "react";
import { uploadCv } from "@/app/actions/profile";
import { ActionForm, SubmitButton } from "@/components/ui/action-form";
import { Field, Input } from "@/components/ui/input";
import { SearchForm } from "../searches/search-form";

export function WelcomeUpload() {
  const router = useRouter();
  return (
    <ActionForm action={uploadCv} onResult={(r) => r.ok && router.refresh()} className="grid gap-3 sm:grid-cols-[1fr_1fr_1fr_auto] sm:items-end">
      <Field label="CV file" htmlFor="w-file">
        <Input id="w-file" name="file" type="file" required accept=".pdf,.docx,.txt,.md,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain,text/markdown" className="py-1" />
      </Field>
      <Field label="Roles you want (optional)" htmlFor="w-roles">
        <Input id="w-roles" name="targetRoles" maxLength={300} placeholder="react developer, frontend engineer" />
      </Field>
      <Field label="Label (optional)" htmlFor="w-label">
        <Input id="w-label" name="label" maxLength={100} placeholder="Defaults to the file name" />
      </Field>
      <SubmitButton size="md" pendingLabel="Reading your CV…">
        Upload
      </SubmitButton>
    </ActionForm>
  );
}

export function WelcomeSearch(props: Omit<ComponentProps<typeof SearchForm>, "initial" | "onDone">) {
  const router = useRouter();
  return <SearchForm {...props} onDone={() => router.push("/jobs")} />;
}
