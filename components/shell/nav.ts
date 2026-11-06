import {
  LayoutDashboard,
  ClipboardCheck,
  ListChecks,
  Layers,
  Radar,
  WandSparkles,
  CalendarDays,
  CalendarRange,
  Bot,
  ImageIcon,
  CheckCheck,
  Send,
  ChartLine,
  Clock,
  FileText,
  Link2,
  IndianRupee,
  Plug,
  Building2,
  Users,
  CreditCard,
  Settings,
  LifeBuoy,
  LayoutGrid,
  MessageCircleQuestion,
  type LucideIcon,
} from "lucide-react";

export type NavItem = { href: string; label: string; icon: LucideIcon; description: string; keywords?: string };
export type NavGroup = { label: string | null; items: NavItem[] };

export const NAV: NavGroup[] = [
  {
    label: null,
    items: [
      { href: "/app", label: "Dashboard", icon: LayoutDashboard, description: "Your overview and next best actions" },
      { href: "/app/assistant", label: "AI assistant", icon: MessageCircleQuestion, description: "Ask questions about your own data", keywords: "ask chat question help ai" },
    ],
  },
  {
    label: "Grow",
    items: [
      { href: "/app/audit", label: "Account audit", icon: ClipboardCheck, description: "Strengths, gaps and evidence for each account" },
      { href: "/app/plan", label: "Action plan", icon: ListChecks, description: "Prioritised growth recommendations", keywords: "recommendations coach" },
      { href: "/app/strategy", label: "Strategy", icon: Layers, description: "Content pillars and weekly plans", keywords: "pillars" },
      { href: "/app/competitors", label: "Competitors", icon: Radar, description: "Public benchmarks and topic gaps" },
    ],
  },
  {
    label: "Create",
    items: [
      { href: "/app/studio", label: "AI studio", icon: WandSparkles, description: "Generate, edit and preview posts", keywords: "create write caption" },
      { href: "/app/studio/plan", label: "Content plans", icon: CalendarRange, description: "AI drafts for the next 7, 15 or 30 days", keywords: "bulk generate month week automation" },
      { href: "/app/calendar", label: "Calendar", icon: CalendarDays, description: "Month, week and list views", keywords: "schedule" },
      { href: "/app/media", label: "Media library", icon: ImageIcon, description: "Images, videos and brand assets", keywords: "upload assets" },
      { href: "/app/approvals", label: "Approvals", icon: CheckCheck, description: "Content waiting for review" },
      { href: "/app/publishing", label: "Publishing", icon: Send, description: "Queue and publish history", keywords: "queue failed retry" },
      { href: "/app/automation", label: "Automation", icon: Bot, description: "Approval or automatic mode, pause and stop publishing", keywords: "autopilot pause stop automatic approval" },
    ],
  },
  {
    label: "Measure",
    items: [
      { href: "/app/analytics", label: "Analytics", icon: ChartLine, description: "Account and post performance" },
      { href: "/app/best-time", label: "Best time to post", icon: Clock, description: "When your audience responds most" },
      { href: "/app/reports", label: "Reports", icon: FileText, description: "Shareable performance reports", keywords: "export pdf csv" },
    ],
  },
  {
    label: "Revenue",
    items: [
      { href: "/app/campaigns", label: "Campaigns & links", icon: Link2, description: "Campaigns, UTM and tracked links", keywords: "utm" },
      { href: "/app/leads", label: "Leads & revenue", icon: IndianRupee, description: "Enquiries, sales and funnel" },
    ],
  },
  {
    label: "Workspace",
    items: [
      { href: "/app/workspaces", label: "All workspaces", icon: LayoutGrid, description: "Every brand or client, with what needs attention", keywords: "agency clients brands overview switch" },
      { href: "/app/accounts", label: "Social accounts", icon: Plug, description: "Connect and manage accounts", keywords: "connect oauth" },
      { href: "/app/brand", label: "Brand profile", icon: Building2, description: "Voice, audience and AI context" },
      { href: "/app/team", label: "Team", icon: Users, description: "Members, roles and invitations" },
      { href: "/app/billing", label: "Billing & usage", icon: CreditCard, description: "Plan, invoices and limits" },
      { href: "/app/settings", label: "Settings", icon: Settings, description: "Workspace, data and privacy" },
      { href: "/app/help", label: "Help & support", icon: LifeBuoy, description: "Guides and contact" },
    ],
  },
];

export const ALL_NAV_ITEMS = NAV.flatMap((g) => g.items);

/** Routes that aren't in the sidebar but still need a title in the mobile top bar. */
const EXTRA_TITLES: Record<string, string> = { "/app/notifications": "Notifications" };

export function titleFor(pathname: string): string {
  const extra = Object.keys(EXTRA_TITLES).find((href) => pathname === href || pathname.startsWith(href + "/"));
  if (extra) return EXTRA_TITLES[extra]!;
  // "/app" is the Dashboard only on an exact match; otherwise it would swallow every unlisted route.
  const match = [...ALL_NAV_ITEMS]
    .sort((a, b) => b.href.length - a.href.length)
    .find((i) => pathname === i.href || (i.href !== "/app" && pathname.startsWith(i.href + "/")));
  return match?.label ?? "";
}
