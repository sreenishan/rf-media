import { after } from "next/server";
import { db } from "@/lib/db";
import { runDueJobsOpportunistically } from "@/lib/jobs/opportunistic";
import { requireWorkspace } from "@/lib/workspace";
import { getEntitlements } from "@/lib/billing/entitlements";
import { demoAllowed } from "@/lib/env";
import { Sidebar } from "@/components/shell/sidebar";
import { Topbar } from "@/components/shell/topbar";
import { VerifyEmailBanner } from "@/components/shell/verify-banner";
import { NavProgressProvider } from "@/components/nav-progress";
import { MobileNavProvider, MobileTabBar } from "@/components/shell/mobile-nav";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const ctx = await requireWorkspace();
  // Publish anything that's due once this page has been sent (the daily cron alone is too slow).
  after(() =>
    runDueJobsOpportunistically().catch((err) => console.error("[jobs] background run failed", err instanceof Error ? err.message : err)),
  );
  const [ent, notifications, unread, reviewCount, failedCount] = await Promise.all([
    getEntitlements(ctx.workspace.id),
    db.notification.findMany({
      where: { userId: ctx.user.id, workspaceId: ctx.workspace.id },
      orderBy: { createdAt: "desc" },
      take: 8,
    }),
    db.notification.count({ where: { userId: ctx.user.id, workspaceId: ctx.workspace.id, readAt: null } }),
    ctx.can("content.approve") ? db.contentItem.count({ where: { workspaceId: ctx.workspace.id, status: "review" } }) : 0,
    db.contentItem.count({ where: { workspaceId: ctx.workspace.id, status: "failed" } }),
  ]);
  const workspaces = ctx.memberships.map((m) => ({ id: m.workspaceId, name: m.workspace.name, role: m.role }));
  const badges = { "/app/approvals": reviewCount, "/app/publishing": failedCount };

  return (
    <NavProgressProvider>
    <MobileNavProvider>
    <div className="flex min-h-dvh">
      <Sidebar
        workspaces={workspaces}
        activeWorkspaceId={ctx.workspace.id}
        trial={ent.trialDaysLeft !== null ? { daysLeft: ent.trialDaysLeft } : null}
        readOnly={ent.readOnly}
        badges={badges}
      />
      <div className="flex min-w-0 flex-1 flex-col">
        <Topbar
          user={{ name: ctx.user.name, email: ctx.user.email }}
          notifications={notifications.map((n) => ({
            id: n.id,
            title: n.title,
            body: n.body,
            link: n.link,
            readAt: n.readAt?.toISOString() ?? null,
            createdAt: n.createdAt.toISOString(),
          }))}
          unread={unread}
          workspaces={workspaces}
          activeWorkspaceId={ctx.workspace.id}
          badges={badges}
          trial={ent.trialDaysLeft !== null ? { daysLeft: ent.trialDaysLeft } : null}
          readOnly={ent.readOnly}
        />
        {!ctx.user.emailVerifiedAt && <VerifyEmailBanner email={ctx.user.email} showOutbox={demoAllowed} />}
        {/* Bottom padding clears the phone tab bar (h-16 + safe area). */}
        <main className="relative isolate mx-auto w-full max-w-[1280px] flex-1 px-4 pt-5 pb-[calc(6rem+env(safe-area-inset-bottom))] sm:px-6 sm:pt-6 lg:px-8 lg:py-8">
          <div
            aria-hidden
            className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-72 bg-[radial-gradient(60%_100%_at_30%_0%,rgb(124_58_237/0.10),rgb(236_72_153/0.05)_45%,transparent_75%)] print:hidden"
          />
          {children}
        </main>
      </div>
      <MobileTabBar attention={reviewCount + failedCount} failed={failedCount} />
    </div>
    </MobileNavProvider>
    </NavProgressProvider>
  );
}
