import type { Metadata } from "next";
import Link from "next/link";
import { UserPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";
import { env } from "@/lib/env";
import { register } from "./actions";

export const metadata: Metadata = { title: "Create account" };

export default async function RegisterPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const query = await searchParams;
  // A hosted instance can't promise "nothing leaves your machine"; only a local one is on the user's own machine.
  const hosted = !/\/\/(localhost|127\.0\.0\.1)(:|\/|$)/.test(env.APP_URL);
  return (
    <main className="flex min-h-screen items-center justify-center px-4 py-16">
      <form action={register} className="flex w-full max-w-sm flex-col gap-4 rounded-lg border border-border-strong bg-surface p-6 shadow-pop">
        <div>
          <h1 className="text-[15px] font-semibold tracking-tight">Create your Jobingo account</h1>
          <p className="mt-0.5 text-xs text-muted">{hosted ? "Takes a minute. Next you upload your CV and see the jobs that match it." : "Stored in your own database."}</p>
        </div>
        <Field label="Username" htmlFor="username" hint="3-32 characters: letters, digits, _ . -">
          <Input id="username" name="username" autoComplete="username" required minLength={3} maxLength={32} pattern="[A-Za-z0-9_.\-]{3,32}" autoFocus />
        </Field>
        <Field label="Password" htmlFor="password" hint="At least 8 characters">
          <Input id="password" name="password" type="password" autoComplete="new-password" required minLength={8} />
        </Field>
        <Field label="Confirm password" htmlFor="confirm">
          <Input id="confirm" name="confirm" type="password" autoComplete="new-password" required minLength={8} />
        </Field>
        {typeof query.error === "string" ? (
          <p role="alert" className="text-xs text-tone-red">
            {query.error}
          </p>
        ) : null}
        <Button type="submit" variant="primary" size="md">
          <UserPlus />
          Create account
        </Button>
        <p className="text-center text-xs text-muted">
          Have an account?{" "}
          <Link href="/login" className="text-fg underline-offset-2 hover:underline">
            Sign in
          </Link>
        </p>
      </form>
    </main>
  );
}
