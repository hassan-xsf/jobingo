import "./ats-boards-db"; // server: boards come from the DB
import "./fetch-proxy"; // server: blocked fetches retry through FETCH_PROXY
import type { JobSource } from "./types";
import { atsSearchSource } from "./ats-discovery";
import { catalog } from "./catalog";
import { env } from "@/lib/env";
import { indeedSource } from "./indeed";
import { joobleApiSource } from "./jooble-api";

/** Every job source: the shared catalog plus server-only ones. Searches with an empty `sources` list use all of them. */
export const SOURCES: JobSource[] = [...catalog(indeedSource), atsSearchSource, ...(env.JOOBLE_API_KEY ? [joobleApiSource] : [])];

export function getSource(id: string): JobSource | undefined {
  return SOURCES.find((s) => s.id === id);
}
