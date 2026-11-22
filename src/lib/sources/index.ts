import "./ats-boards-db"; // server: boards come from the DB
import type { JobSource } from "./types";
import { greenhouseSource } from "./greenhouse";
import { leverSource } from "./lever";
import { ashbySource } from "./ashby";
import { smartrecruitersSource } from "./smartrecruiters";
import { workableSource } from "./workable";
import { atsSearchSource } from "./ats-discovery";
import { linkedinSource } from "./linkedin";
import { indeedSource } from "./indeed";
import { remotiveSource } from "./remotive";
import { remoteokSource } from "./remoteok";
import { arbeitnowSource } from "./arbeitnow";
import { hnSource } from "./hn";
import { simplifySource } from "./simplify";

/** Every job source. Searches with an empty `sources` list use all of them. */
export const SOURCES: JobSource[] = [
  linkedinSource,
  indeedSource,
  atsSearchSource,
  greenhouseSource,
  leverSource,
  ashbySource,
  smartrecruitersSource,
  workableSource,
  simplifySource,
  hnSource,
  remotiveSource,
  remoteokSource,
  arbeitnowSource,
];

export function getSource(id: string): JobSource | undefined {
  return SOURCES.find((s) => s.id === id);
}
