import { Sidebar } from "@/components/shell/nav";
import { ExtensionBanner, ExtensionPill, ExtensionProvider } from "@/components/extension";
import { currentUser, isAdmin } from "@/lib/current-user";
import { env } from "@/lib/env";
import { SOURCES } from "@/lib/sources";
import { logout } from "@/app/login/actions";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await currentUser();
  // Boards only a browser can search: real-browser tab boards, plus whatever this server is configured not to fetch.
  const browserOnly = SOURCES.filter((s) => s.browserOnly || (env.SERVER_SOURCES.length > 0 && !env.SERVER_SOURCES.includes(s.id))).length;
  return (
    <ExtensionProvider username={user.username}>
      <div className="flex min-h-screen flex-col lg:flex-row">
        <Sidebar
          dryRun={env.DRY_RUN}
          coldEmail={env.COLD_EMAIL}
          admin={isAdmin(user.username)}
          footer={
            <div className="space-y-2">
              <ExtensionPill />
              <form action={logout} className="flex items-center justify-between gap-2">
                <span className="font-medium text-muted">{user.username}</span>
                <button type="submit" className="hover:text-fg">
                  Sign out
                </button>
              </form>
            </div>
          }
        />
        <main className="min-w-0 flex-1">
          <div className="mx-auto w-full max-w-[1400px] px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
            <ExtensionBanner browserOnly={browserOnly} total={SOURCES.length} />
            {children}
          </div>
        </main>
      </div>
    </ExtensionProvider>
  );
}
