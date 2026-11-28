"use client";

import { useState } from "react";
import { ActionForm, SubmitButton } from "@/components/ui/action-form";
import { Checkbox, Field, Input, Select } from "@/components/ui/input";
import type { FormAction } from "@/app/actions/result";

export interface ProviderMeta {
  id: string;
  name: string;
  baseUrl: string;
  fast: string;
  smart: string;
  needsKey: boolean;
  keyUrl?: string;
}

export interface KeyValues {
  id: number;
  provider: string;
  label: string;
  baseUrl: string;
  fastModel: string;
  smartModel: string;
  isDefault: boolean;
}

/** Add or edit a key. Changing the provider prefills its base URL and models. */
export function KeyForm({ action, providers, initial }: { action: FormAction; providers: ProviderMeta[]; initial?: KeyValues }) {
  const [provider, setProvider] = useState(initial?.provider ?? providers[0].id);
  const meta = providers.find((p) => p.id === provider) ?? providers[0];
  const [baseUrl, setBaseUrl] = useState(initial?.baseUrl ?? "");
  const [fast, setFast] = useState(initial?.fastModel ?? meta.fast);
  const [smart, setSmart] = useState(initial?.smartModel ?? meta.smart);

  return (
    <ActionForm action={action} resetOnSuccess={!initial} className="grid gap-3 sm:grid-cols-2">
      {initial ? <input type="hidden" name="id" value={initial.id} /> : null}
      <Field label="Provider">
        <Select
          name="provider"
          value={provider}
          onChange={(e) => {
            const next = providers.find((p) => p.id === e.target.value)!;
            setProvider(next.id);
            setBaseUrl("");
            setFast(next.fast);
            setSmart(next.smart);
          }}
        >
          {providers.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Label" hint="Optional, e.g. 'personal OpenAI'">
        <Input name="label" defaultValue={initial?.label} placeholder={meta.name} maxLength={60} />
      </Field>
      <Field
        label="API key"
        hint={
          <>
            {initial ? "Leave empty to keep the saved key" : meta.needsKey ? "Encrypted at rest with APP_SECRET" : "Not needed for this provider"}
            {meta.keyUrl ? (
              <>
                {" · "}
                <a href={meta.keyUrl} target="_blank" rel="noreferrer" className="text-accent hover:underline">
                  Get a {meta.name.replace(/ \(.*\)$/, "")} key
                </a>
              </>
            ) : null}
          </>
        }
        className="sm:col-span-2"
      >
        <Input name="apiKey" type="password" autoComplete="off" placeholder={initial ? "••••••••" : "sk-..."} required={!initial && meta.needsKey} />
      </Field>
      <Field label="Base URL" hint={meta.baseUrl ? `Default: ${meta.baseUrl}` : "Required: any OpenAI-compatible /v1 endpoint"} className="sm:col-span-2">
        <Input name="baseUrl" value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} placeholder={meta.baseUrl || "https://host/v1"} required={provider === "custom"} />
      </Field>
      <Field label="Fast model" hint="Cheap: scoring, form fields, CV parsing">
        <Input name="fastModel" value={fast} onChange={(e) => setFast(e.target.value)} required />
      </Field>
      <Field label="Smart model" hint="Only for writing emails / cover notes. Empty = fast model">
        <Input name="smartModel" value={smart} onChange={(e) => setSmart(e.target.value)} />
      </Field>
      <label className="flex items-center gap-2 text-xs text-muted sm:col-span-2">
        <Checkbox name="isDefault" defaultChecked={initial?.isDefault} /> Use this key by default
      </label>
      <div className="sm:col-span-2">
        <SubmitButton size="md">{initial ? "Save changes" : "Add key"}</SubmitButton>
      </div>
    </ActionForm>
  );
}
