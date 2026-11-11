import {
  LayoutDashboard,
  ClipboardCheck,
  ListChecks,
  Layers,
  Radar,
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
  SquarePen,
  type LucideIcon,
} from "lucide-react";

export type NavItem = {
  href: string;
  label: string;
  icon: LucideIcon;
  description: string;
  keywords?: string;
  /** Other routes this item stands for (e.g. Create covers the post editor). */
  also?: string[];
};
export type NavGroup = { label: string | null; items: NavItem[] };

// Labels are plain words: what the page is for, not what the feature is called.
export const NAV: NavGroup[] = [
  {
    label: null,
    items: [
      { href: "/app", label: "Home", icon: LayoutDashboard, description: "Your overview and what to do next", keywords: "dashboard overview start" },
      {
        href: "/app/create",
        label: "Create",
        icon: SquarePen,
        description: "Write a caption, design a photo or make a video",
        keywords: "new post caption write ai studio photo image design carousel story video reel",
        also: ["/app/studio"],
      },
      { href: "/app/assistant", label: "Ask AI", icon: MessageCircleQuestion, description: "Ask questions about your own accounts and posts", keywords: "assistant chat question help ai" },
    ],
  },
  {
    label: "Posts",
    items: [
      { href: "/app/calendar", label: "Calendar", icon: CalendarDays, description: "See and schedule your posts", keywords: "schedule month week list drafts" },
      { href: "/app/approvals", label: "Approvals", icon: CheckCheck, description: "Posts waiting for someone to approve them", keywords: "review approve" },
      { href: "/app/publishing", label: "Post status", icon: Send, description: "What's queued, posted or failed", keywords: "publishing queue failed retry history posted" },
      { href: "/app/media", label: "Photos & videos", icon: ImageIcon, description: "Your media library: upload, sort and reuse", keywords: "media library upload assets images designs" },
      { href: "/app/studio/plan", label: "Plan many posts", icon: CalendarRange, description: "AI drafts for the next 7, 15 or 30 days", keywords: "content plans bulk generate month week" },
      { href: "/app/automation", label: "Auto-posting", icon: Bot, description: "Approve each post or post automatically; pause or stop anytime", keywords: "automation autopilot pause stop automatic approval" },
    ],
  },
  {
    label: "Grow",
    items: [
      { href: "/app/audit", label: "Account check-up", icon: ClipboardCheck, description: "What's working and what to fix on each account", keywords: "audit strengths gaps score" },
      { href: "/app/plan", label: "Action plan", icon: ListChecks, description: "Your next steps to grow, most important first", keywords: "recommendations coach to-do" },
      { href: "/app/strategy", label: "What to post", icon: Layers, description: "Your content themes and weekly plan", keywords: "strategy pillars themes ideas" },
      { href: "/app/competitors", label: "Competitors", icon: Radar, description: "How similar accounts are doing, and topics you're missing" },
    ],
  },
  {
    label: "Track",
    items: [
      { href: "/app/analytics", label: "Results", icon: ChartLine, description: "How your accounts and posts are doing", keywords: "analytics performance reach engagement followers insights" },
      { href: "/app/best-time", label: "Best time to post", icon: Clock, description: "When your audience responds most" },
      { href: "/app/reports", label: "Reports", icon: FileText, description: "Reports to share or download", keywords: "export pdf csv" },
    ],
  },
  {
    label: "Sales",
    items: [
      { href: "/app/campaigns", label: "Campaigns & links", icon: Link2, description: "Tracked links and campaigns", keywords: "utm" },
      { href: "/app/leads", label: "Leads & sales", icon: IndianRupee, description: "Enquiries and sales from social media", keywords: "leads revenue funnel customers" },
    ],
  },
  {
    label: "Workspace",
    items: [
      { href: "/app/accounts", label: "Connected accounts", icon: Plug, description: "Connect Instagram, Facebook and more", keywords: "social accounts connect oauth reconnect" },
      { href: "/app/brand", label: "Brand profile", icon: Building2, description: "What the AI should know about your business", keywords: "voice audience tone" },
      { href: "/app/team", label: "Team", icon: Users, description: "People, roles and invitations" },
      { href: "/app/billing", label: "Plan & billing", icon: CreditCard, description: "Your plan, usage and receipts", keywords: "billing usage invoices upgrade" },
      { href: "/app/settings", label: "Settings", icon: Settings, description: "Workspace, data and privacy" },
      { href: "/app/workspaces", label: "All workspaces", icon: LayoutGrid, description: "Every brand or client, with what needs attention", keywords: "agency clients brands overview switch" },
      { href: "/app/help", label: "Help", icon: LifeBuoy, description: "Guides and how to contact us", keywords: "support guide contact" },
    ],
  },
];

export const ALL_NAV_ITEMS = NAV.flatMap((g) => g.items);

/**
 * How specifically `pathname` matches a route: the length of the longest matching prefix, or -1.
 * "/app" only matches itself, or it would swallow every route.
 */
export function routeMatch(pathname: string, prefixes: string[]): number {
  let best = -1;
  for (const p of prefixes) {
    const hit = p === "/app" ? pathname === "/app" : pathname === p || pathname.startsWith(p + "/");
    if (hit && p.length > best) best = p.length;
  }
  return best;
}

export const navMatch = (pathname: string, item: NavItem) => routeMatch(pathname, [item.href, ...(item.also ?? [])]);

/** The nav item for a page: the most specific match, so "/app/studio/plan" is Plan many posts, not Create. */
export function activeNavItem(pathname: string): NavItem | undefined {
  let best: NavItem | undefined;
  let len = -1;
  for (const item of ALL_NAV_ITEMS) {
    const m = navMatch(pathname, item);
    if (m > len) {
      best = item;
      len = m;
    }
  }
  return best;
}

/** Routes that aren't in the sidebar but still need a title in the mobile top bar. */
const EXTRA_TITLES: Record<string, string> = {
  "/app/notifications": "Notifications",
  "/app/studio": "Post",
  "/app/studio/repurpose": "Turn into posts",
  "/app/create/photo": "Design a photo",
  "/app/create/video": "Make a video",
};

export function titleFor(pathname: string): string {
  const item = activeNavItem(pathname);
  const itemLen = item ? navMatch(pathname, item) : -1;
  let extra: string | undefined;
  let extraLen = -1;
  for (const [href, title] of Object.entries(EXTRA_TITLES)) {
    const m = routeMatch(pathname, [href]);
    if (m > extraLen) {
      extra = title;
      extraLen = m;
    }
  }
  // A page-specific title wins over the menu item it belongs to (the post editor is under Create).
  if (extra && extraLen >= itemLen) return extra;
  return item?.label ?? "";
}
