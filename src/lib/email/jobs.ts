import type { JobDef } from "@/lib/pipeline/run-job";
import { queueFollowUps } from "./followup";
import { checkInboxes } from "./inbox";
import { sendQueued } from "./send";

export const emailSendJob: JobDef = {
  id: "email-send",
  title: "Send queued cold emails",
  schedule: "*/5 * * * *",
  async run({ limit, userId }) {
    const r = await sendQueued(limit ?? 5, { userId });
    return { processed: r.processed, succeeded: r.succeeded, failed: r.failed, message: [...new Set(r.notes)].join("; ") || undefined };
  },
};

export const emailInboxJob: JobDef = {
  id: "email-inbox",
  title: "Read replies and bounces",
  schedule: "*/15 * * * *",
  async run() {
    const r = await checkInboxes();
    return { processed: r.processed, succeeded: r.succeeded, failed: r.failed, message: r.notes.join("; ") || undefined };
  },
};

export const emailFollowupJob: JobDef = {
  id: "email-followup",
  title: "Queue follow-ups",
  schedule: "0 * * * *",
  async run() {
    return queueFollowUps();
  },
};
