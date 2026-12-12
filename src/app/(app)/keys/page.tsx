import type { Metadata } from "next";
import { and, desc, eq, gte, sql } from "drizzle-orm";
import { KeyRound } from "lucide-react";
import { db, schema } from "@/db";
import { AI_PROVIDERS } from "@/lib/ai";
import { decrypt, maskKey } from "@/lib/crypto";
import { requireUserId } from "@/lib/current-user";
import { formatNumber } from "@/components/format";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { EmptyState, Expandable, PageHeader, TableWrap } from "@/components/ui/misc";
import { ActionForm, SubmitButton } from "@/components/ui/action-form";
import { Pill } from "@/components/ui/status-pill";
import { KeyForm, type ProviderMeta } from "./key-form";
import { deleteKey, saveKey, setDefaultKey, testKeyAction } from "@/app/actions/keys";

export const metadata: Metadata = { title: "AI keys" };

const providers: ProviderMeta[] = Object.entries(AI_PROVIDERS).map(([id, p]) => ({ id, ...p }));

function masked(enc: string | null): string {
  if (!enc) return "none";
  try {
    return maskKey(decrypt(enc));
  } catch {
    return "unreadable: delete it and add it again";
  }
}

export default async function KeysPage() {
  const userId = await requireUserId();
  const since = new Date(Date.now() - 7 * 86_400_000);
  const [keys, usage] = await Promise.all([
    db.select().from(schema.aiKeys).where(eq(schema.aiKeys.userId, userId)).orderBy(desc(schema.aiKeys.isDefault), schema.aiKeys.id),
    db
      .select({
        task: schema.aiUsage.task,
        model: schema.aiUsage.model,
        calls: sql<number>`count(*) filter (where not ${schema.aiUsage.cached})::int`,
        cached: sql<number>`count(*) filter (where ${schema.aiUsage.cached})::int`,
        failed: sql<number>`count(*) filter (where not ${schema.aiUsage.ok})::int`,
        input: sql<number>`coalesce(sum(${schema.aiUsage.inputTokens}), 0)::int`,
        output: sql<number>`coalesce(sum(${schema.aiUsage.outputTokens}), 0)::int`,
      })
      .from(schema.aiUsage)
      .where(and(eq(schema.aiUsage.userId, userId), gte(schema.aiUsage.createdAt, since)))
      .groupBy(schema.aiUsage.task, schema.aiUsage.model)
      .orderBy(sql`5 desc`),
  ]);

  return (
    <>
      <PageHeader
        title="AI keys"
        description="Bring your own key. Jobingo never ships a key of its own; every call is billed to the provider you add here."
      />
      <div className="grid gap-4">
        <Card>
          <CardHeader title="Your keys" description="The default key is used for every AI task." />
          {keys.length === 0 ? (
            <EmptyState icon={<KeyRound />} title="No AI key yet" description="Jobingo still works without one (rule-based scoring, answer bank, templates). Add a key to unlock AI reranking, field answers and email drafts." />
          ) : (
            <ul className="divide-y divide-border">
              {keys.map((k) => (
                <li key={k.id} className="flex flex-col gap-2 px-4 py-3">
                  <div className="flex flex-wrap items-center gap-2 text-[13px]">
                    <span className="font-medium">{k.label}</span>
                    <span className="text-muted">{AI_PROVIDERS[k.provider as keyof typeof AI_PROVIDERS]?.name ?? k.provider}</span>
                    <code className="font-mono text-2xs text-subtle">{masked(k.keyEnc)}</code>
                    <span className="text-xs text-muted">
                      fast <code className="font-mono">{k.fastModel}</code>
                      {k.smartModel ? (
                        <>
                          {" "}· smart <code className="font-mono">{k.smartModel}</code>
                        </>
                      ) : null}
                    </span>
                    {k.isDefault ? <Pill tone="green">Default</Pill> : null}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <ActionForm action={testKeyAction} className="flex items-center gap-2">
                      <input type="hidden" name="id" value={k.id} />
                      <SubmitButton variant="secondary" size="xs" pendingLabel="Testing">
                        Test
                      </SubmitButton>
                    </ActionForm>
                    {!k.isDefault ? (
                      <ActionForm action={setDefaultKey}>
                        <input type="hidden" name="id" value={k.id} />
                        <SubmitButton variant="ghost" size="xs">
                          Make default
                        </SubmitButton>
                      </ActionForm>
                    ) : null}
                    <ActionForm action={deleteKey} confirm={`Delete the key "${k.label}"? This can't be undone.`}>
                      <input type="hidden" name="id" value={k.id} />
                      <SubmitButton variant="danger" size="xs">
                        Delete
                      </SubmitButton>
                    </ActionForm>
                  </div>
                  <Expandable summary="Edit">
                    <KeyForm
                      action={saveKey}
                      providers={providers}
                      initial={{ id: k.id, provider: k.provider, label: k.label, baseUrl: k.baseUrl ?? "", fastModel: k.fastModel, smartModel: k.smartModel ?? "", isDefault: k.isDefault }}
                    />
                  </Expandable>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card>
          <CardHeader title="Add a key" description="OpenAI, Anthropic, Gemini, OpenRouter, Groq, a local Ollama, or any OpenAI-compatible endpoint." />
          <CardBody>
            <KeyForm action={saveKey} providers={providers} />
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="How Jobingo saves tokens" />
          <CardBody className="text-xs leading-relaxed text-muted">
            <ul className="list-disc space-y-1 pl-4">
              <li>Rules first: jobs are scored by keywords against your CVs for free; only the top few per run go to the AI.</li>
              <li>Answer bank: every form question you answer once is reused. The AI only sees questions it has never seen.</li>
              <li>Batching: one call per form (all unknown fields) and one call per rerank batch, never one per item.</li>
              <li>Cache: an identical prompt is answered from the database, with no new call.</li>
              <li>Fast model for everything except writing; a daily token budget (Settings) stops all AI calls once reached.</li>
            </ul>
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="Usage, last 7 days" />
          {usage.length === 0 ? (
            <EmptyState title="No AI calls yet" />
          ) : (
            <TableWrap>
              <table className="w-full text-[13px]">
                <thead className="text-left text-2xs uppercase tracking-wider text-subtle">
                  <tr className="border-b border-border">
                    <th className="px-4 py-2 font-medium">Task</th>
                    <th className="px-4 py-2 font-medium">Model</th>
                    <th className="px-4 py-2 text-right font-medium">Calls</th>
                    <th className="px-4 py-2 text-right font-medium">Cache hits</th>
                    <th className="px-4 py-2 text-right font-medium">Failed</th>
                    <th className="px-4 py-2 text-right font-medium">Tokens in / out</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {usage.map((u) => (
                    <tr key={`${u.task}-${u.model}`}>
                      <td className="px-4 py-2">{u.task}</td>
                      <td className="px-4 py-2 font-mono text-xs text-muted">{u.model}</td>
                      <td className="num px-4 py-2 text-right">{formatNumber(u.calls)}</td>
                      <td className="num px-4 py-2 text-right">{formatNumber(u.cached)}</td>
                      <td className="num px-4 py-2 text-right">{formatNumber(u.failed)}</td>
                      <td className="num px-4 py-2 text-right">
                        {formatNumber(u.input)} / {formatNumber(u.output)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
          )}
        </Card>
      </div>
    </>
  );
}
