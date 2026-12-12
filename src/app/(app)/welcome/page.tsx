import Link from "next/link";
import { redirect } from "next/navigation";
import { count, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { requireUserId } from "@/lib/current-user";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/misc";
import { formSources, searchDefaults } from "../searches/defaults";
import { WelcomeSearch, WelcomeUpload } from "./steps";

export const metadata = { title: "Welcome" };

/** First run after /register: upload a CV → confirm a search prefilled from it → the matched jobs. */
export default async function WelcomePage() {
  const userId = await requireUserId();
  const [[cvs], [searches]] = await Promise.all([
    db.select({ n: count() }).from(schema.cvs).where(eq(schema.cvs.userId, userId)),
    db.select({ n: count() }).from(schema.searches).where(eq(schema.searches.userId, userId)),
  ]);
  if (searches.n > 0) redirect("/jobs");
  const step = cvs.n ? 2 : 1;
  const { experience, defaults } = step === 2 ? await searchDefaults(userId) : { experience: "any", defaults: {} };

  return (
    <div className="max-w-3xl space-y-5">
      <PageHeader title="Welcome to Jobingo" description={`Step ${step} of 2. Two quick steps and you'll see jobs that match you.`} />
      {step === 1 ? (
        <Card>
          <CardHeader title="Upload your CV" description="PDF, DOCX, TXT or MD, up to 5 MB. Jobingo reads your skills, location and years of experience from it, and fills your profile." />
          <CardBody>
            <WelcomeUpload />
          </CardBody>
        </Card>
      ) : (
        <Card>
          <CardHeader title="Confirm your first search" description="Prefilled from your CV. Change anything, then create it to see your matches." />
          <CardBody>
            <WelcomeSearch sources={formSources()} experience={experience} defaults={defaults} />
          </CardBody>
        </Card>
      )}
      <p className="text-xs text-muted">
        <Link href={step === 1 ? "/searches" : "/"} className="hover:text-fg hover:underline">
          Skip this step
        </Link>
      </p>
    </div>
  );
}
