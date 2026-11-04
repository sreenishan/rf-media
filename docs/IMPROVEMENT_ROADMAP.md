# RF Media — Audit & Improvement Roadmap

_November 2026. Compares the current platform with the "make it more competitive" recommendations and the PRD. Rules carried over from the PRD: official platform APIs only, no fabricated analytics, preserve working modules, ship phase by phase._

## 1. Audit summary

RF Media already covers most of Phases 1–3 of the recommendation list. The biggest gaps aren't missing screens but **launch blockers** (email, platform apps, file storage, payments) and a handful of **AI and automation features** that competitors advertise.

**Legend:** ✅ built and working · 🟡 partly built or built but not usable on staging · ❌ not built

### 1.1 AI features

| Recommendation | Status | What exists today |
|---|---|---|
| AI content generator | ✅ | Hook, caption, script, CTA, hashtags, alt text; 10 languages; per-part regenerate; safety flags; unsupported-claim checks |
| AI brand voice | ✅ | Brand profile (tone, audience, offers, CTAs, words to avoid) feeds every draft. It doesn't yet *learn* from the customer's past posts |
| AI content calendar | ✅ | Strategy → "Plan a week" proposes posts by pillar, format and best time |
| AI growth advisor | ✅ **new** | Dashboard card: what changed vs the previous period, likely drivers (frequency, format, pillar), what to try next |
| AI competitor analysis | 🟡 | Manual public observations only (no official API gives competitor metrics) |
| AI hashtag research | 🟡 | Hashtags are generated per post; no research from the account's own hashtag performance |
| AI content scoring | ❌ | Pre-publish checks exist (length, media, flags) but no quality/engagement score |
| AI content repurposing | ❌ | — |
| AI image generator | ❌ | Also blocked by file storage |
| AI video generator | ❌ | Defer: high cost, low reliability |
| AI chat assistant | ❌ | — |

### 1.2 Platform integrations

| Platform | Status | Note |
|---|---|---|
| Instagram, Facebook | 🟡 | Adapters built; **Meta developer app + app review needed** |
| LinkedIn | 🟡 | Adapter built; developer app needed |
| YouTube | 🟡 | Adapter built; Google OAuth app needed |
| TikTok, Pinterest, X | ❌ | Shown as "Planned" with a clear label |
| Per-account capability display | ✅ | Each account shows permissions, status and last sync |

### 1.3 Analytics & growth intelligence

| Recommendation | Status |
|---|---|
| Overview dashboard, follower growth, engagement, reach/impressions | ✅ |
| Best-performing posts, format & pillar comparison | ✅ |
| Best time to post (with confidence and sample size) | ✅ |
| Weekly/monthly reports | 🟡 Manual snapshots; no automatic weekly email |
| Audience demographics | ❌ Depends on platform API access |
| Competitor benchmarking | 🟡 Manual |

### 1.4 Revenue & leads

| Recommendation | Status |
|---|---|
| Lead management, campaign tracking, UTM links, sales funnel, revenue dashboard | ✅ (Agency plan; included in the free trial) |
| Conversion analytics | 🟡 Reach → clicks → leads → won; no visitor-to-lead rate yet |
| ROI calculator | ❌ Campaigns have no budget/cost field |
| Lead scoring | ❌ |
| CRM integration | ❌ No webhook or export integrations beyond CSV |

### 1.5 UI/UX

| Recommendation | Status |
|---|---|
| Premium SaaS look, collapsible sidebar, global search (Ctrl K), drag-and-drop calendar, live previews, notification centre, responsive mobile/PWA, consistent design system | ✅ |
| Light **and dark** themes | ❌ Light only |
| Customisable dashboard widgets | ❌ |

### 1.6 Automation

| Recommendation | Status |
|---|---|
| Scheduling, approval workflows, failed-publish notifications, multi-account publishing, AI weekly plans | ✅ |
| Recurring content schedules | ❌ |
| Automated performance reports (email) | ❌ |
| Automated campaign alerts | ❌ |
| Automatic repurposing | ❌ |

### 1.7 SaaS management

| Recommendation | Status |
|---|---|
| Multi-tenant workspaces, multiple accounts, 6 roles, plans, usage limits, free trial, audit log | ✅ |
| Payment gateway | 🟡 Razorpay built; keys not configured |
| Client management for agencies | 🟡 Separate workspaces + Client role; no agency overview across workspaces |
| Super-admin dashboard | ❌ |
| White-label | ❌ |

### 1.8 Launch blockers (not features, but they stop real customers)

1. **Email sending** (Resend): verification, password reset and invites only reach the dev outbox. The dev outbox is publicly reachable on staging.
2. **Meta / LinkedIn / Google developer apps**: no real account can be connected.
3. **File storage** (Cloudflare R2): no image/video uploads, so Instagram posts can't be scheduled.
4. **Payments** (Razorpay): plan changes are simulated.

## 2. Prioritised roadmap

Effort: S ≈ 1 day, M ≈ 2–4 days, L ≈ 1–2 weeks (estimates).

### Phase A — Launch readiness (do first)

| # | Item | Effort | Acceptance criteria |
|---|---|---|---|
| A1 | Email via Resend | S | Sign-up verification, password reset and invite emails arrive in a real inbox; `/dev/outbox` returns 404 when an email provider is configured |
| A2 | File storage via R2 | S | Upload an image in Media library; attach it to an Instagram post; post passes checks and can be scheduled |
| A3 | Meta app + review package | M (+ review wait) | Connect a real Instagram Business account; sync shows real metrics; privacy policy and data-deletion URLs live |
| A4 | LinkedIn and YouTube apps | S each | Connect real accounts; publish a text post to LinkedIn |
| A5 | Razorpay live keys | S | Upgrade from trial charges the card and the webhook activates the plan |

### Phase B — Intelligence (the main differentiator)

| # | Item | Effort | Acceptance criteria |
|---|---|---|---|
| B1 | **Growth Advisor** ✅ done | M | Dashboard explains period-over-period change with evidence, sample sizes and confidence; says "not enough posts" below 5 posts; never shows a cause as fact |
| B2 | AI content score (pre-publish) | M | Each draft gets a 0–100 score from transparent checks (hook length, CTA present, format fit, pillar performance, best-time slot) with a reason per point; no "predicted likes" |
| B3 | Hashtag insights from own posts | S | Shows which of the account's hashtags appear on above-average posts (≥3 uses), with sample counts |
| B4 | Brand voice from past posts | M | Optional: pick 5–10 past captions as style examples; drafts use them; examples are visible and removable |
| B5 | AI assistant (chat) | L | Answers questions about the workspace's own data with links to the evidence; refuses to invent numbers |

### Phase C — Revenue

| # | Item | Effort | Acceptance criteria |
|---|---|---|---|
| C1 | Campaign budget + ROI | S | Campaign has optional spend; page shows ROI = (won revenue − spend) ÷ spend, labelled "team-entered revenue" |
| C2 | Visitor-to-lead conversion | S | Funnel shows click → lead rate per campaign and tracked link |
| C3 | Lead scoring (rules first) | M | Score from source, status age, value and campaign; score reasons visible; editable weights |
| C4 | CRM webhooks | M | Outgoing webhook on lead created/updated (signed); Zapier/Make compatible; delivery log with retries |

### Phase D — Automation

| # | Item | Effort | Acceptance criteria |
|---|---|---|---|
| D1 | Weekly email digest | S | Monday email per workspace: KPIs vs last week, Growth Advisor headline, posts scheduled this week; unsubscribe link |
| D2 | Content repurposing | M | Paste a blog/video script → drafts for 2–4 chosen platforms, each respecting platform limits and the no-invented-facts rules |
| D3 | Recurring posts | M | "Repeat weekly/monthly" on a post creates future drafts (not auto-published) |
| D4 | Campaign alerts | S | Notify when a campaign's clicks or leads drop 50% week over week, or a tracked link gets 0 clicks for 7 days |

### Phase E — Scale & agency

| # | Item | Effort | Acceptance criteria |
|---|---|---|---|
| E1 | Dark theme | M | System/light/dark toggle; every screen passes contrast checks in both |
| E2 | Agency overview | M | One page listing all client workspaces with KPIs and pending approvals |
| E3 | Super-admin dashboard | M | Internal-only: workspaces, plans, usage, failed jobs; access audited |
| E4 | White-label reports | M | Agency logo/colours on reports and client view; RF Media branding removable on Agency plan |
| E5 | AI image generation | M | Generate an image from a prompt into the media library; labelled AI-generated |

### Deliberately deferred

- **AI video generation, social listening, influencer discovery, viral content insights:** these need data that official APIs don't provide to small apps, or carry high cost. Revisit after launch with customer demand.
- **Trending hashtags:** no official source; B3 uses the account's own data instead.

## 3. Changes made in this round

- **Growth Advisor** on the dashboard (`lib/analytics/advisor.ts`, `components/growth-advisor.tsx`), with tests.
- **AI drafts no longer add unsupported facts**: stricter prompt plus automatic review flags for sourcing, schedule, scarcity, quality and discount claims.
- **Free trial unlocks every feature**, including Campaigns and Leads, with an in-page note about which plan includes them afterwards.
