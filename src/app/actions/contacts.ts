"use server";

import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import { requireUserId } from "@/lib/current-user";
import { findContactsByInput, findContactsForJob } from "@/lib/contacts";
import { siteDomain, upsertCompany } from "@/lib/contacts/domain";
import { hostOf } from "@/lib/contacts/html";
import { coldEmailOff } from "./cold-email";
import { fail, ok, toFailure, zodMessage, type ActionResult } from "./result";

const findSchema = z.object({
  input: z.string().trim().min(2, "Enter a company name or domain").max(200),
  role: z.string().trim().max(120).default(""),
});

/** "Find contacts" form: company name or domain, optional role to target the hiring manager. */
export async function findContactsAction(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const off = coldEmailOff();
  if (off) return off;
  try {
    const userId = await requireUserId();
    const p = findSchema.safeParse({ input: fd.get("input"), role: fd.get("role") ?? "" });
    if (!p.success) return fail(zodMessage(p.error));
    const r = await findContactsByInput(userId, p.data.input, p.data.role);
    revalidatePath("/contacts");
    return r.found ? ok(r.message) : fail(r.message);
  } catch (err) {
    return toFailure(err);
  }
}

/** For the jobs page: form with a hidden jobId. */
export async function findContactsForJobAction(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const off = coldEmailOff();
  if (off) return off;
  try {
    const userId = await requireUserId();
    const jobId = z.coerce.number().int().positive().safeParse(fd.get("jobId"));
    if (!jobId.success) return fail("Invalid job");
    const r = await findContactsForJob(userId, jobId.data);
    revalidatePath("/contacts");
    return r.found ? ok(r.message) : fail(r.message);
  } catch (err) {
    return toFailure(err);
  }
}

const contactSchema = z.object({
  id: z.coerce.number().int().positive().optional(),
  company: z.string().trim().min(1, "Company is required").max(200),
  name: z.string().trim().min(1, "Name is required").max(120),
  title: z.string().trim().max(120).default(""),
  email: z.union([z.literal(""), z.string().trim().toLowerCase().email("Invalid email")]).default(""),
  linkedinUrl: z.union([z.literal(""), z.string().trim().url("Invalid LinkedIn URL")]).default(""),
});

export async function saveContactAction(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const off = coldEmailOff();
  if (off) return off;
  try {
    const userId = await requireUserId();
    const p = contactSchema.safeParse({
      id: fd.get("id") || undefined,
      company: fd.get("company"),
      name: fd.get("name"),
      title: fd.get("title") ?? "",
      email: fd.get("email") ?? "",
      linkedinUrl: fd.get("linkedinUrl") ?? "",
    });
    if (!p.success) return fail(zodMessage(p.error));
    const d = p.data;
    const values = {
      name: d.name,
      title: d.title,
      email: d.email || null,
      linkedinUrl: d.linkedinUrl || null,
      // A typed-in address is the user's claim, not something we verified.
      emailStatus: "unknown",
      source: "manual",
    };
    if (d.id) {
      const [row] = await db
        .update(schema.contacts)
        .set(values)
        .where(and(eq(schema.contacts.id, d.id), eq(schema.contacts.userId, userId)))
        .returning({ id: schema.contacts.id });
      if (!row) return fail("Contact not found");
    } else {
      const isDomain = /^(https?:\/\/)?[a-z0-9-]+(\.[a-z0-9-]+)+(\/.*)?$/i.test(d.company);
      const domain = isDomain ? siteDomain(hostOf(d.company.includes("://") ? d.company : `https://${d.company}`)) : d.email ? d.email.split("@")[1] : null;
      const name = isDomain ? domain!.split(".")[0].replace(/^./, (c) => c.toUpperCase()) : d.company;
      const company = await upsertCompany(name, domain);
      await db
        .insert(schema.contacts)
        .values({ ...values, userId, companyId: company.id })
        .onConflictDoUpdate({ target: [schema.contacts.userId, schema.contacts.companyId, schema.contacts.name], set: values });
    }
    revalidatePath("/contacts");
    return ok(d.id ? "Contact updated" : "Contact added");
  } catch (err) {
    return toFailure(err);
  }
}

export async function deleteContactAction(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const off = coldEmailOff();
  if (off) return off;
  try {
    const userId = await requireUserId();
    const id = z.coerce.number().int().positive().safeParse(fd.get("id"));
    if (!id.success) return fail("Invalid contact");
    await db.delete(schema.contacts).where(and(eq(schema.contacts.id, id.data), eq(schema.contacts.userId, userId)));
    revalidatePath("/contacts");
    return ok("Contact deleted");
  } catch (err) {
    return toFailure(err);
  }
}
