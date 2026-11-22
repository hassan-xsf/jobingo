import type { JobDef } from "./run-job";
import { discoverJob } from "@/lib/discover";
import { emailFollowupJob, emailInboxJob, emailSendJob } from "@/lib/email/jobs";
import { contactsJob } from "@/lib/contacts";
import { autoApplyJob } from "@/lib/apply/auto";

/**
 * Every scheduled job. Order = pipeline order for `npm run job -- all`.
 */
export const JOBS: JobDef[] = [discoverJob, contactsJob, autoApplyJob, emailFollowupJob, emailSendJob, emailInboxJob];

export function findJob(id: string): JobDef | undefined {
  return JOBS.find((j) => j.id === id);
}
