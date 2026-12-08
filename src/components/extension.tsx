"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { extensionToken } from "@/app/actions/extension";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { Puzzle, X } from "lucide-react";
import { cn } from "@/components/cn";

/**
 * Link to the Jobingo extension through its content script (extension/src/content.ts "bridge"): window messages on this
 * origin only. The page learns whether the extension is installed and signed in, and can start a search run in the
 * user's browser with live progress. Nothing secret crosses: the extension keeps its token.
 */

export type ExtStatus = "checking" | "missing" | "signed-out" | "connected";
export interface ExtProgress {
  running: boolean;
  search?: string;
  done?: number;
  total?: number;
  found?: number;
  newJobs?: number;
}
interface Ext {
  status: ExtStatus;
  version: string | null;
  progress: ExtProgress | null;
  /** Run one search (or every active one) in the user's browser. Resolves with the extension's summary. */
  run(searchId?: number): Promise<string>;
  /** Open an apply page in a new tab; the extension fills the form there on its own. */
  apply(jobId: number, url: string): void;
  /** Auto-apply queue run by the extension, one job at a time. Null when idle. */
  queue: { left: number; total: number; skipped: number } | null;
  applyAll(jobs: { jobId: number; url: string }[]): void;
  stopApply(): void;
}

const Ctx = createContext<Ext>({ status: "checking", version: null, progress: null, run: async () => "No extension", apply: () => {}, queue: null, applyAll: () => {}, stopApply: () => {} });
export const useExtension = () => useContext(Ctx);

type Queue = { running: boolean; left: number; total: number; skipped: number };
type FromExt = { jobingo: "ext"; type: "hello"; version: string; signedIn: boolean; user?: string; queue?: Queue } | ({ jobingo: "ext"; type: "queue" } & Queue) | ({ jobingo: "ext"; type: "progress" } & ExtProgress) | { jobingo: "ext"; type: "done"; id: string; text: string };

export function ExtensionProvider({ username, children }: { username: string; children: ReactNode }) {
  const router = useRouter();
  const [status, setStatus] = useState<ExtStatus>("checking");
  const [version, setVersion] = useState<string | null>(null);
  const [progress, setProgress] = useState<ExtProgress | null>(null);
  const [queue, setQueue] = useState<Ext["queue"]>(null);
  const waiting = useRef(new Map<string, (text: string) => void>());
  const connecting = useRef(false);
  const wasRunning = useRef(false);

  useEffect(() => {
    const on = (e: MessageEvent) => {
      if (e.source !== window || e.origin !== location.origin) return;
      const d = e.data as FromExt | null;
      if (d?.jobingo !== "ext") return;
      if (d.type === "hello") {
        setVersion(d.version);
        setQueue(d.queue?.running ? d.queue : null);
        // Signed out, on another server, or on another account: connect it to this user, once per page load.
        // (No `user` at all = an extension older than auto-connect: trust its sign-in.)
        if (!d.signedIn || (d.user !== undefined && d.user !== username)) {
          setStatus("signed-out");
          if (!connecting.current) {
            connecting.current = true;
            void extensionToken().then((t) => window.postMessage({ jobingo: "page", type: "connect", ...t }, location.origin));
          }
        } else setStatus("connected");
      } else if (d.type === "queue") setQueue(d.running ? d : null);
      else if (d.type === "progress") {
        setProgress(d.running ? d : null);
        // A run finished (started here, from the popup or in the background): show what it found.
        if (wasRunning.current && !d.running) router.refresh();
        wasRunning.current = d.running;
      } else if (d.type === "done") {
        waiting.current.get(d.id)?.(d.text);
        waiting.current.delete(d.id);
        setProgress(null);
      }
    };
    window.addEventListener("message", on);
    window.postMessage({ jobingo: "page", type: "ping" }, location.origin);
    // The content script answers within a few ms of page load; silence means it isn't installed (or points elsewhere).
    const t = setTimeout(() => setStatus((s) => (s === "checking" ? "missing" : s)), 2000);
    return () => {
      window.removeEventListener("message", on);
      clearTimeout(t);
    };
  }, [username, router]);

  const run = useCallback(
    (searchId?: number) =>
      new Promise<string>((resolve) => {
        const id = Math.random().toString(36).slice(2);
        waiting.current.set(id, resolve);
        setProgress({ running: true, done: 0, total: 0, found: 0 });
        window.postMessage({ jobingo: "page", type: "run", id, searchId }, location.origin);
      }),
    [],
  );

  const apply = useCallback((jobId: number, url: string) => window.postMessage({ jobingo: "page", type: "apply", jobId, url }, location.origin), []);

  const applyAll = useCallback((jobs: { jobId: number; url: string }[]) => window.postMessage({ jobingo: "page", type: "applyAll", jobs }, location.origin), []);
  const stopApply = useCallback(() => window.postMessage({ jobingo: "page", type: "applyStop" }, location.origin), []);

  return <Ctx.Provider value={{ status, version, progress, run, apply, queue, applyAll, stopApply }}>{children}</Ctx.Provider>;
}

/** Sidebar status line. */
export function ExtensionPill() {
  const { status, progress } = useExtension();
  if (status === "checking") return null;
  const tone = status === "connected" ? "bg-accent" : status === "signed-out" ? "bg-tone-amber" : "bg-subtle";
  const label = progress?.running
    ? `Searching ${progress.done ?? 0}/${progress.total || "?"} · ${progress.found ?? 0} found`
    : status === "connected"
      ? "Extension connected"
      : status === "signed-out"
        ? "Extension: sign in"
        : "No extension";
  return (
    <Link href="/extension" className="flex items-center gap-2 text-2xs text-muted hover:text-fg">
      <span className={cn("size-1.5 rounded-full", tone, progress?.running && "animate-pulse")} aria-hidden />
      {label}
    </Link>
  );
}

const DISMISS = "jobingo.extBannerDismissed";

/** Top-of-page nudge: without the extension, most job boards can't be searched. */
export function ExtensionBanner({ browserOnly, total }: { browserOnly: number; total: number }) {
  const { status } = useExtension();
  const path = usePathname();
  const [hidden, setHidden] = useState(true);
  useEffect(() => {
    try {
      setHidden(sessionStorage.getItem(DISMISS) === status);
    } catch {
      setHidden(false);
    }
  }, [status]);
  if (hidden || path === "/extension" || (status !== "missing" && status !== "signed-out")) return null;
  const dismiss = () => {
    setHidden(true);
    try {
      sessionStorage.setItem(DISMISS, status);
    } catch {
      /* private mode */
    }
  };
  return (
    <div className="mb-5 flex items-start gap-3 rounded-lg border border-accent/30 bg-accent/[0.07] px-4 py-3 text-[13px]">
      <Puzzle className="mt-0.5 size-4 shrink-0 text-accent" aria-hidden />
      <div className="min-w-0 flex-1">
        {status === "missing" ? (
          <>
            <p className="font-medium text-fg">Install the Jobingo extension to find far more jobs</p>
            <p className="mt-0.5 text-muted">
              Without it, Jobingo searches {total - browserOnly} boards from the server. The extension searches all {total} from your own browser: Glassdoor, ZipRecruiter, Wellfound,
              Jooble, NaukriGulf, Bayt and others that block servers, plus more pages of LinkedIn and Indeed.
            </p>
          </>
        ) : (
          <>
            <p className="font-medium text-fg">Sign in to the Jobingo extension</p>
            <p className="mt-0.5 text-muted">It's installed, but signed out, so it can't search for you. Click the Jobingo icon in Chrome's toolbar and sign in.</p>
          </>
        )}
        <Link href="/extension" className="mt-1.5 inline-block text-xs font-medium text-accent hover:underline">
          {status === "missing" ? "How to install (2 minutes)" : "Help"}
        </Link>
      </div>
      <button type="button" onClick={dismiss} className="rounded p-1 text-subtle hover:bg-surface-2 hover:text-fg" aria-label="Hide this message">
        <X className="size-3.5" />
      </button>
    </div>
  );
}
