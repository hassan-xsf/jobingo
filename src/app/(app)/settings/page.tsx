import type { Metadata } from "next";
import Link from "next/link";
import { requireUserId } from "@/lib/current-user";
import { getSetting } from "@/lib/settings";
import { env } from "@/lib/env";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Expandable, PageHeader } from "@/components/ui/misc";
import { ActionForm, SubmitButton } from "@/components/ui/action-form";
import { Checkbox, Field, Input } from "@/components/ui/input";
import { changePasswordAction, saveAiSettings, saveApplySettings, saveSearchSettings } from "@/app/actions/settings";

export const metadata: Metadata = { title: "Settings" };

export default async function SettingsPage() {
  const userId = await requireUserId();
  const [ai, apply, search] = await Promise.all([getSetting(userId, "ai"), getSetting(userId, "apply"), getSetting(userId, "search")]);

  return (
    <>
      <PageHeader
        title="Settings"
        description={
          <>
            {env.COLD_EMAIL ? (
              <>
                Mailbox and cold email settings are on <Link href="/outreach" className="text-fg underline-offset-2 hover:underline">Cold email</Link>.{" "}
              </>
            ) : null}
            AI providers are on{" "}
            <Link href="/keys" className="text-fg underline-offset-2 hover:underline">AI keys</Link>.
          </>
        }
      />
      <div className="grid gap-4 xl:grid-cols-2">
        <Card>
          <CardHeader title="AI" description="Limits that keep token spend predictable." />
          <CardBody>
            <ActionForm action={saveAiSettings} className="grid gap-3 sm:grid-cols-2">
              <Field label="Daily token budget" hint="Input + output tokens per UTC day across all tasks. 0 = no cap.">
                <Input name="dailyTokenBudget" type="number" min={0} defaultValue={ai.dailyTokenBudget} required />
              </Field>
              <Field label="AI rerank: top N jobs per run" hint="0 = never rerank with AI">
                <Input name="rerankTopN" type="number" min={0} max={200} defaultValue={ai.rerankTopN} required />
              </Field>
              <Field label="AI rerank: minimum rule score" hint="Jobs below this never reach the AI">
                <Input name="rerankMinScore" type="number" min={0} max={100} defaultValue={ai.rerankMinScore} required />
              </Field>
              <Field label="Writing tone">
                <Input name="tone" defaultValue={ai.tone} maxLength={200} />
              </Field>
              {env.COLD_EMAIL ? (
                <label className="flex items-center gap-2 text-xs text-muted">
                  <Checkbox name="useAiForEmails" defaultChecked={ai.useAiForEmails} /> AI drafts cold emails (else template)
                </label>
              ) : ai.useAiForEmails ? (
                <input type="hidden" name="useAiForEmails" value="on" /> // keeps the saved choice while cold email is off
              ) : null}
              <label className="flex items-center gap-2 text-xs text-muted">
                <Checkbox name="useAiForUnknownFields" defaultChecked={ai.useAiForUnknownFields} /> AI answers form questions not in the answer bank
              </label>
              <div className="sm:col-span-2">
                <SubmitButton size="md">Save AI settings</SubmitButton>
              </div>
            </ActionForm>
          </CardBody>
        </Card>

        <Card>
          <CardHeader
            title="Auto-apply"
            description={env.DRY_RUN ? "DRY_RUN=true: forms are filled and screenshotted but never submitted." : "DRY_RUN=false: auto-apply really submits."}
          />
          <CardBody>
            <ActionForm action={saveApplySettings} className="grid gap-3 sm:grid-cols-2">
              <Field label="Daily cap" hint="Max auto-submitted applications per day">
                <Input name="dailyCap" type="number" min={0} max={500} defaultValue={apply.dailyCap} required />
              </Field>
              <Field label="Minimum fit score" hint="AI score if present, else rule score">
                <Input name="minScore" type="number" min={0} max={100} defaultValue={apply.minScore} required />
              </Field>
              <label className="flex items-center gap-2 text-xs text-muted sm:col-span-2">
                <Checkbox name="autoApplyEnabled" defaultChecked={apply.autoApplyEnabled} /> Enable auto-apply (Greenhouse, Lever, Ashby forms without captcha)
              </label>
              <div className="sm:col-span-2">
                <SubmitButton size="md">Save apply settings</SubmitButton>
              </div>
            </ActionForm>
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="Account" description="Change your password." />
          <CardBody>
            <ActionForm action={changePasswordAction} resetOnSuccess className="grid gap-3">
              <Field label="Current password">
                <Input name="current" type="password" autoComplete="current-password" required />
              </Field>
              <Field label="New password" hint="At least 8 characters">
                <Input name="next" type="password" autoComplete="new-password" minLength={8} required />
              </Field>
              <Field label="Confirm new password">
                <Input name="confirm" type="password" autoComplete="new-password" minLength={8} required />
              </Field>
              <div>
                <SubmitButton size="md">Change password</SubmitButton>
              </div>
            </ActionForm>
          </CardBody>
        </Card>
        <Expandable summary="Advanced: paid web search keys (optional)" className="text-xs xl:col-span-2">
          <Card>
            <CardHeader
              title="Search providers"
              description="Free by default: self-hosted SearXNG, then DuckDuckGo. Paid keys are optional and only used as extra fallbacks."
            />
            <CardBody>
              <ActionForm action={saveSearchSettings} className="grid gap-3">
                <Field label="Serper API key" hint="google.serper.dev — 2,500 free queries per account">
                  <Input name="serperKey" type="password" autoComplete="off" defaultValue={search.serperKey} />
                </Field>
                <Field label="Brave Search API key" hint="api.search.brave.com">
                  <Input name="braveKey" type="password" autoComplete="off" defaultValue={search.braveKey} />
                </Field>
                <div>
                  <SubmitButton size="md">Save search settings</SubmitButton>
                </div>
              </ActionForm>
            </CardBody>
          </Card>
        </Expandable>
      </div>
    </>
  );
}
