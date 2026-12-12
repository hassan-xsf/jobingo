import type { Metadata } from "next";
import { desc, eq, sql } from "drizzle-orm";
import { Download, FileText, MessageSquareText, Upload, UserRound } from "lucide-react";
import { db, schema } from "@/db";
import { requireUserId } from "@/lib/current-user";
import { countriesIn } from "@/lib/apply/match";
import { EEO_DEFAULT, FACT_FIELDS, FACT_KEYS } from "@/lib/cv/facts";
import { deleteAnswer, deleteCv, saveAnswerAction, saveProfile, setDefaultCv, updateCv, uploadCv } from "@/app/actions/profile";
import { ActionForm, SubmitButton } from "@/components/ui/action-form";
import { buttonClass } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { EmptyState, PageHeader, TableWrap } from "@/components/ui/misc";
import { Pill } from "@/components/ui/status-pill";
import { formatDateTime } from "@/components/format";

export const metadata: Metadata = { title: "Profile & CVs" };

const EEO_OPTIONS = [EEO_DEFAULT, "Male", "Female", "Non-binary", "Yes", "No", "I am not a protected veteran", "I don't have a disability"];

export default async function ProfilePage() {
  const userId = await requireUserId();
  const [[profile], cvs, answers] = await Promise.all([
    db.select().from(schema.profiles).where(eq(schema.profiles.userId, userId)),
    db
      .select({
        id: schema.cvs.id,
        label: schema.cvs.label,
        targetRoles: schema.cvs.targetRoles,
        filename: schema.cvs.filename,
        keywords: schema.cvs.keywords,
        isDefault: schema.cvs.isDefault,
        textLength: sql<number>`length(${schema.cvs.text})`,
        createdAt: schema.cvs.createdAt,
      })
      .from(schema.cvs)
      .where(eq(schema.cvs.userId, userId))
      .orderBy(desc(schema.cvs.createdAt)),
    db.select().from(schema.answers).where(eq(schema.answers.userId, userId)).orderBy(desc(schema.answers.updatedAt)),
  ]);
  const p = profile ?? { fullName: "", email: "", phone: "", location: "", headline: "", summary: "", links: {}, skills: [], facts: {} };
  const links = p.links as Record<string, string>;
  const facts = p.facts as Record<string, string>;
  // The old free-text "workAuthorization" fact moves into the per-country list (saved on the next Save).
  if (!facts.workAuthCountries && facts.workAuthorization) facts.workAuthCountries = countriesIn(facts.workAuthorization).join(", ") || facts.workAuthorization;
  const custom = Object.entries(facts).filter(([k]) => !FACT_KEYS.includes(k) && k !== "workAuthorization");

  return (
    <div className="space-y-6">
      <PageHeader
        title="Profile & CVs"
        description="Everything autofill uses. Upload one CV per kind of role; Jobingo picks the best one per job. Saved answers are reused before any AI call."
      />

      <Card>
        <CardHeader icon={<Upload />} title="Your CVs" description="PDF, DOCX, TXT or MD, up to 5 MB. Target roles decide which CV goes with which job." />
        <CardBody className="space-y-4">
          <ActionForm action={uploadCv} resetOnSuccess className="grid gap-3 sm:grid-cols-[1fr_1.5fr_1.5fr_auto] sm:items-end">
            <Field label="Label (optional)" htmlFor="cv-label">
              <Input id="cv-label" name="label" maxLength={100} placeholder="Defaults to the file name" />
            </Field>
            <Field label="Target roles" htmlFor="cv-roles">
              <Input id="cv-roles" name="targetRoles" maxLength={300} placeholder="backend engineer, node, api" />
            </Field>
            <Field label="File" htmlFor="cv-file">
              <Input id="cv-file" name="file" type="file" required accept=".pdf,.docx,.txt,.md,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain,text/markdown" className="py-1" />
            </Field>
            <SubmitButton size="md" pendingLabel="Uploading…">
              Upload
            </SubmitButton>
          </ActionForm>

          {cvs.length ? (
            <TableWrap>
              <table className="w-full text-[13px]">
                <thead className="text-left text-2xs uppercase tracking-wider text-subtle">
                  <tr>
                    <th className="py-2 pr-3 font-medium">Label & target roles</th>
                    <th className="py-2 pr-3 font-medium">File</th>
                    <th className="py-2 pr-3 font-medium">Keywords</th>
                    <th className="py-2 pr-3 font-medium">Added</th>
                    <th className="py-2 font-medium" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {cvs.map((cv) => (
                    <tr key={cv.id} className="align-top">
                      <td className="py-2 pr-3">
                        <ActionForm action={updateCv} className="flex flex-wrap items-center gap-2">
                          <input type="hidden" name="id" value={cv.id} />
                          <Input name="label" defaultValue={cv.label} aria-label="Label" maxLength={100} className="w-40" />
                          <Input name="targetRoles" defaultValue={cv.targetRoles} aria-label="Target roles" maxLength={300} className="w-64" />
                          <SubmitButton size="xs" variant="secondary">
                            Save
                          </SubmitButton>
                          {cv.isDefault ? <Pill tone="teal">Default</Pill> : null}
                        </ActionForm>
                      </td>
                      <td className="py-2 pr-3">
                        <span className="inline-flex items-center gap-1.5 text-muted">
                          <FileText className="size-3.5" aria-hidden />
                          {cv.filename}
                        </span>
                        {!cv.textLength ? <p className="text-2xs text-tone-amber">No text extracted (scanned PDF?)</p> : null}
                      </td>
                      <td className="py-2 pr-3 text-muted" title={cv.keywords.join(", ")}>
                        {cv.keywords.length}
                      </td>
                      <td className="py-2 pr-3 text-muted">{formatDateTime(cv.createdAt)}</td>
                      <td className="py-2">
                        <div className="flex justify-end gap-1.5">
                          <a href={`/profile/cv/${cv.id}`} className={buttonClass("ghost", "xs")} aria-label={`Download ${cv.filename}`}>
                            <Download />
                          </a>
                          {!cv.isDefault ? (
                            <ActionForm action={setDefaultCv} showMessage={false}>
                              <input type="hidden" name="id" value={cv.id} />
                              <SubmitButton size="xs" variant="ghost">
                                Make default
                              </SubmitButton>
                            </ActionForm>
                          ) : null}
                          <ActionForm action={deleteCv} confirm={`Delete "${cv.label}"? Jobs that used it will pick another CV.`} showMessage={false}>
                            <input type="hidden" name="id" value={cv.id} />
                            <SubmitButton size="xs" variant="danger">
                              Delete
                            </SubmitButton>
                          </ActionForm>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
          ) : (
            <EmptyState icon={<FileText />} title="No CVs yet" description="Upload your first CV. Your profile below is filled from it." />
          )}
        </CardBody>
      </Card>

      <Card>
        <CardHeader icon={<UserRound />} title="Profile" description="Used to fill application forms and sign cold emails." />
        <CardBody>
          <ActionForm action={saveProfile} className="space-y-5">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <Field label="Full name" htmlFor="fullName">
                <Input id="fullName" name="fullName" defaultValue={p.fullName} maxLength={200} autoComplete="name" />
              </Field>
              <Field label="Email" htmlFor="email">
                <Input id="email" name="email" type="email" defaultValue={p.email} maxLength={200} autoComplete="email" />
              </Field>
              <Field label="Phone" htmlFor="phone">
                <Input id="phone" name="phone" defaultValue={p.phone} maxLength={50} autoComplete="tel" />
              </Field>
              <Field label="Location" htmlFor="location">
                <Input id="location" name="location" defaultValue={p.location} maxLength={200} placeholder="City, Country" />
              </Field>
              <Field label="Headline" htmlFor="headline" className="lg:col-span-2">
                <Input id="headline" name="headline" defaultValue={p.headline} maxLength={200} placeholder="Full-stack engineer, 3 years" />
              </Field>
              <Field label="Summary" htmlFor="summary" className="sm:col-span-2 lg:col-span-3">
                <Textarea id="summary" name="summary" defaultValue={p.summary} maxLength={2000} />
              </Field>
              <Field label="Skills" htmlFor="skills" hint="Comma separated" className="sm:col-span-2 lg:col-span-3">
                <Input id="skills" name="skills" defaultValue={p.skills.join(", ")} maxLength={3000} />
              </Field>
              {(["linkedin", "github", "portfolio", "website", "twitter"] as const).map((k) => (
                <Field key={k} label={k === "twitter" ? "X / Twitter" : k[0].toUpperCase() + k.slice(1)} htmlFor={`link-${k}`}>
                  <Input id={`link-${k}`} name={k} type="url" defaultValue={links[k] ?? ""} maxLength={300} placeholder="https://" />
                </Field>
              ))}
            </div>

            <div>
              <h3 className="mb-1 text-xs font-semibold text-fg">Facts for autofill</h3>
              <p className="mb-3 text-2xs text-subtle">Answers to the questions almost every application asks. EEO questions default to "{EEO_DEFAULT}".</p>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {FACT_FIELDS.map((f) => {
                  const value = facts[f.key] ?? ("eeo" in f ? EEO_DEFAULT : "");
                  return (
                    <Field key={f.key} label={f.label} htmlFor={`fact-${f.key}`}>
                      {"options" in f ? (
                        <Select id={`fact-${f.key}`} name={`fact_${f.key}`} defaultValue={value}>
                          {f.options.map((o) => (
                            <option key={o} value={o}>
                              {o || "Not set"}
                            </option>
                          ))}
                        </Select>
                      ) : "eeo" in f ? (
                        <Input id={`fact-${f.key}`} name={`fact_${f.key}`} defaultValue={value} maxLength={500} list="eeo-options" />
                      ) : (
                        <Input id={`fact-${f.key}`} name={`fact_${f.key}`} defaultValue={value} maxLength={500} placeholder={"placeholder" in f ? f.placeholder : undefined} />
                      )}
                    </Field>
                  );
                })}
              </div>
              <datalist id="eeo-options">
                {EEO_OPTIONS.map((o) => (
                  <option key={o} value={o} />
                ))}
              </datalist>
            </div>

            <div>
              <h3 className="mb-1 text-xs font-semibold text-fg">Custom facts</h3>
              <p className="mb-3 text-2xs text-subtle">Anything else forms ask you, e.g. "Clearance level" or "Preferred shift". Clear a row to remove it.</p>
              <div className="space-y-2">
                {[...custom, ["", ""], ["", ""], ["", ""]].map(([k, v], i) => (
                  <div key={`${k}-${i}`} className="grid gap-2 sm:grid-cols-[1fr_2fr]">
                    <Input name="custom_key" defaultValue={k} maxLength={100} placeholder="Fact" aria-label={`Custom fact ${i + 1} name`} />
                    <Input name="custom_value" defaultValue={v} maxLength={500} placeholder="Value" aria-label={`Custom fact ${i + 1} value`} />
                  </div>
                ))}
              </div>
            </div>

            <SubmitButton size="md" pendingLabel="Saving…">
              Save profile
            </SubmitButton>
          </ActionForm>
        </CardBody>
      </Card>

      <Card>
        <CardHeader
          icon={<MessageSquareText />}
          title="Answer bank"
          description="Every application question you (or the AI) answer is saved here and reused, so the AI never pays for the same question twice."
        />
        <CardBody className="space-y-4">
          <ActionForm action={saveAnswerAction} resetOnSuccess className="grid gap-2 sm:grid-cols-[1fr_1.5fr_auto] sm:items-end">
            <Field label="Question" htmlFor="new-q">
              <Input id="new-q" name="question" required maxLength={500} placeholder="Why do you want to work here?" />
            </Field>
            <Field label="Answer" htmlFor="new-a">
              <Input id="new-a" name="answer" required maxLength={5000} />
            </Field>
            <SubmitButton size="md">Add</SubmitButton>
          </ActionForm>

          {answers.length ? (
            <div className="divide-y divide-border">
              {answers.map((a) => (
                <div key={a.id} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-start">
                  <ActionForm action={saveAnswerAction} className="grid min-w-0 flex-1 gap-2 sm:grid-cols-[1fr_1.5fr_auto] sm:items-start">
                    <input type="hidden" name="id" value={a.id} />
                    <Textarea name="question" defaultValue={a.question} required maxLength={500} aria-label="Question" className="min-h-9" />
                    <Textarea name="answer" defaultValue={a.answer} required maxLength={5000} aria-label="Answer" className="min-h-9" />
                    <div className="flex items-center gap-2">
                      <SubmitButton size="xs" variant="secondary">
                        Save
                      </SubmitButton>
                      <Pill tone={a.source === "user" ? "green" : a.source === "ai" ? "violet" : "teal"}>{a.source}</Pill>
                      <span className="num text-2xs text-subtle" title="Times reused">
                        ×{a.uses}
                      </span>
                    </div>
                  </ActionForm>
                  <ActionForm action={deleteAnswer} confirm="Delete this saved answer?" showMessage={false}>
                    <input type="hidden" name="id" value={a.id} />
                    <SubmitButton size="xs" variant="ghost">
                      Delete
                    </SubmitButton>
                  </ActionForm>
                </div>
              ))}
            </div>
          ) : (
            <EmptyState icon={<MessageSquareText />} title="No saved answers yet" description="They're added as you fill applications with the extension, or add your own above." />
          )}
        </CardBody>
      </Card>
    </div>
  );
}
