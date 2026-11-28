"use client";

import { CheckCircle2, CircleAlert, Loader2 } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardBody } from "@/components/ui/card";
import { useExtension } from "@/components/extension";

export function ExtensionStatusCard({ total, serverCount }: { total: number; serverCount: number }) {
  const ext = useExtension();
  const [result, setResult] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const p = ext.progress;
  return (
    <Card>
      <CardBody className="flex flex-wrap items-center gap-3 text-[13px]">
        {ext.status === "checking" ? (
          <Loader2 className="size-4 animate-spin text-subtle" aria-hidden />
        ) : ext.status === "connected" ? (
          <CheckCircle2 className="size-4 text-accent" aria-hidden />
        ) : (
          <CircleAlert className="size-4 text-tone-amber" aria-hidden />
        )}
        <div className="min-w-0 flex-1">
          <p className="font-medium text-fg">
            {ext.status === "checking"
              ? "Looking for the extension…"
              : ext.status === "connected"
                ? `Connected (v${ext.version}): all ${total} boards are searched from this browser`
                : ext.status === "signed-out"
                  ? "Installed, but signed out"
                  : `Not installed in this browser: only ${serverCount} of ${total} boards are searched`}
          </p>
          <p className="text-2xs text-muted" aria-live="polite">
            {busy && p?.total ? `${p.search ?? ""} · ${p.done}/${p.total} boards · ${p.found ?? 0} jobs found` : busy ? "Starting…" : result ?? ""}
          </p>
        </div>
        {ext.status === "connected" ? (
          <Button
            variant="primary"
            size="sm"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              setResult(await ext.run());
              setBusy(false);
            }}
          >
            {busy ? "Searching…" : "Run all searches now"}
          </Button>
        ) : null}
      </CardBody>
    </Card>
  );
}
