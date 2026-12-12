import type { JobDef } from "./run-job";
import { discoverJob } from "@/lib/discover";
import { crawlJob } from "@/lib/discover/crawl";
import { emailFollowupJob, emailInboxJob, emailSendJob } from "@/lib/email/jobs";
import { contactsJob } from "@/lib/contacts";
import { autoApplyJob } from "@/lib/apply/auto";
import { env } from "@/lib/env";
import { atsDiscoverJob } from "./ats-discover";
import { closedJob } from "./closed";
import { describeJob } from "./describe";
import { pruneJob } from "./prune";

/**
 * Every scheduled job. Order = pipeline order for `npm run job -- all`.
 */
export const JOBS: JobDef[] = [
  crawlJob,
  describeJob,
  atsDiscoverJob,
  discoverJob,
  ...(env.COLD_EMAIL ? [contactsJob] : []),
  autoApplyJob,
  ...(env.COLD_EMAIL ? [emailFollowupJob, emailSendJob, emailInboxJob] : []),
  closedJob,
  pruneJob,
];

export function findJob(id: string): JobDef | undefined {
  return JOBS.find((j) => j.id === id);
}
