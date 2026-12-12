import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { experienceFromYears } from "@/lib/scoring/rules";
import { regionOf } from "@/lib/sources/types";
import { SOURCES } from "@/lib/sources";
import type { SearchValues } from "./search-form";

/** Boards for the search form, grouped the way the UI shows them. */
export const formSources = () => SOURCES.map((s) => ({ id: s.id, name: s.name, kind: s.kind, region: regionOf(s), ext: !!s.browserOnly }));

/** A new search prefilled from the profile and CVs: target roles (or headline, or top skills) and location. */
export async function searchDefaults(userId: number): Promise<{ experience: string; defaults: Partial<SearchValues> }> {
  const [[profile], cvs] = await Promise.all([
    db.select({ facts: schema.profiles.facts, location: schema.profiles.location, headline: schema.profiles.headline, skills: schema.profiles.skills }).from(schema.profiles).where(eq(schema.profiles.userId, userId)),
    db.select({ targetRoles: schema.cvs.targetRoles }).from(schema.cvs).where(eq(schema.cvs.userId, userId)),
  ]);
  const roles = [...new Set(cvs.flatMap((c) => c.targetRoles.split(/[,\n]/).map((r) => r.trim()).filter(Boolean)))].slice(0, 5).join(", ");
  const keywords = (roles || profile?.headline || (profile?.skills ?? []).slice(0, 4).join(", ")).slice(0, 300);
  const defaults: Partial<SearchValues> = {};
  if (keywords) Object.assign(defaults, { keywords, name: `${keywords.split(",")[0].trim()} jobs`.slice(0, 120) });
  if (profile?.location) defaults.location = profile.location.slice(0, 120);
  return { experience: experienceFromYears(profile?.facts.yearsExperience), defaults };
}
