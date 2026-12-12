import { Download } from "lucide-react";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Kbd, PageHeader } from "@/components/ui/misc";
import { env } from "@/lib/env";
import { SOURCES } from "@/lib/sources";
import { TAB_BOARDS } from "@/lib/sources/tab-boards";
import { REGIONS, regionOf } from "@/lib/sources/types";
import { ExtensionStatusCard } from "./status";

export const metadata = { title: "Extension" };

export default function ExtensionPage() {
  const serverRuns = SOURCES.filter((s) => !s.browserOnly && (!env.SERVER_SOURCES.length || env.SERVER_SOURCES.includes(s.id)));
  const extOnly = SOURCES.filter((s) => !serverRuns.includes(s));
  const signInHelps = TAB_BOARDS.filter((b) => b.tab.loginHelps && b.tab.signIn);
  return (
    <div className="max-w-3xl space-y-5">
      <PageHeader
        title="Jobingo extension"
        description="Finds jobs from your own browser, fills applications from your profile, and links this site to Chrome. You always click Submit yourself."
      />

      <ExtensionStatusCard total={SOURCES.length} serverCount={serverRuns.length} />

      <Card>
        <CardHeader title="Install (2 minutes)" />
        <CardBody className="space-y-4 text-[13px]">
          <ol className="list-decimal space-y-3 pl-5 text-muted marker:text-subtle">
            <li>
              <ButtonLink href="/extension/download" variant="primary" size="sm" prefetch={false}>
                <Download aria-hidden /> Download the extension
              </ButtonLink>
              <p className="mt-1 text-2xs">A zip already set up for this server. Unzip it anywhere you'll keep it.</p>
            </li>
            <li>
              Open <Kbd>chrome://extensions</Kbd> and turn on <span className="text-fg">Developer mode</span> (top right).
            </li>
            <li>
              Click <span className="text-fg">Load unpacked</span> and pick the unzipped folder.
            </li>
            <li>
              Click the Jobingo icon in the toolbar (pin it from the puzzle menu) and sign in with your Jobingo username and password.
            </li>
          </ol>
          <p className="text-2xs text-subtle">Updating later: download again, replace the folder, then click the reload icon on the Jobingo card in chrome://extensions.</p>
        </CardBody>
      </Card>

      {signInHelps.length ? (
        <Card>
          <CardHeader title="Unlock more jobs: sign in to these in Chrome" />
          <CardBody className="space-y-2 text-[13px]">
            <p className="text-muted">
              These sites show more results to signed-in visitors. Sign in once in the same Chrome; the extension reads search results with your normal session and never signs in for you.
            </p>
            <ul className="divide-y divide-border rounded-md border border-border">
              {signInHelps.map((b) => (
                <li key={b.id} className="flex items-center justify-between gap-3 px-3 py-2">
                  <span>
                    {b.name}
                    {b.id === "linkedin-signed-in" ? <span className="ml-2 text-2xs text-subtle">turn on “Search my signed-in LinkedIn” in the extension settings</span> : null}
                  </span>
                  <a href={b.tab.signIn} target="_blank" rel="noreferrer" className="text-xs text-accent hover:underline">
                    Sign in ↗
                  </a>
                </li>
              ))}
            </ul>
          </CardBody>
        </Card>
      ) : null}

      <Card>
        <CardHeader title={`Boards only the extension can search (${extOnly.length})`} />
        <CardBody className="space-y-3 text-[13px]">
          <p className="text-muted">These block servers but work in a normal browser. With the extension, each run opens their search pages in a minimized window, reads the jobs and closes them.</p>
          {(Object.keys(REGIONS) as (keyof typeof REGIONS)[]).map((r) => {
            const group = extOnly.filter((s) => regionOf(s) === r);
            return group.length ? (
              <div key={r}>
                <p className="mb-1 text-2xs font-semibold uppercase tracking-wide text-subtle">{REGIONS[r]}</p>
                <p className="text-fg">{group.map((s) => s.name).join(", ")}</p>
              </div>
            ) : null;
          })}
        </CardBody>
      </Card>
    </div>
  );
}
