import { Sidebar } from "@/components/shell/nav";
import { currentUser } from "@/lib/current-user";
import { env } from "@/lib/env";
import { logout } from "@/app/login/actions";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await currentUser();
  return (
    <div className="flex min-h-screen flex-col lg:flex-row">
      <Sidebar
        dryRun={env.DRY_RUN}
        footer={
          <form action={logout} className="flex items-center justify-between gap-2">
            <span className="font-medium text-muted">{user.username}</span>
            <button type="submit" className="hover:text-fg">
              Sign out
            </button>
          </form>
        }
      />
      <main className="min-w-0 flex-1">
        <div className="mx-auto w-full max-w-[1400px] px-4 py-6 sm:px-6 lg:px-8 lg:py-8">{children}</div>
      </main>
    </div>
  );
}
