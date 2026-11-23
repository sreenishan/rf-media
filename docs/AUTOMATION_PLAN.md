# AI analysis & automated posting — Phase 1 analysis and plan

_November 2026. Response to the "Master Implementation Prompt: AI-Powered Social Media Account Analysis & Automated Posting". Phase 1 = repository analysis; no code was changed for it._

> **Update, 6 November 2026:** Phase A (A1–A6) is built, tested and live on staging. The tables below show the current status; section 3 lists what was built and where. What remains needs your developer apps (Phase B) or a decision (section 4).
>
> **Update, 7 November 2026:** Instagram (part of B2) is built ahead of the Meta app: connecting, post and daily insights import, and publishing photos, carousels and reels. It's tested against a stand-in for Instagram's API and waits for the Meta app and R2 storage to be verified live ([docs/instagram-setup.md](instagram-setup.md)). Files over 4 MB, such as reel videos, now upload straight from the browser to R2, since Vercel refuses larger requests through the app.

> **Update, 11 November 2026:** Facebook Pages (the rest of B2's publishing) is built ahead of the Meta app: connecting Pages, and publishing text posts, photos, several photos in one post, and videos, with lost-reply recovery so a post is never sent twice. It's tested against a stand-in for Facebook's API and waits for the Meta app's Pages configuration to be verified live ([docs/facebook-setup.md](facebook-setup.md)). Page insights import and YouTube remain.
>
> **Update, 11 November 2026 (storage):** file storage can now be a private **Vercel Blob** store (`STORAGE_DRIVER=vercel-blob`), free on Vercel's Hobby plan with no card, in place of R2. Uploads over 4 MB still go straight from the browser to storage, and Instagram and Facebook get links that expire. Where the tables below say R2, any file storage works.

## 1. What the repository already has

**Stack:** Next.js 15 (App Router, server actions), Prisma (SQLite locally, Postgres on Neon for staging/production), custom session auth with workspaces and 6 roles, Vercel hosting, AI through Anthropic / xAI / Groq (staging: Groq). PRD: `AI_Social_Media_Growth_App_PRD.md`; earlier roadmap: `docs/IMPROVEMENT_ROADMAP.md`; launch steps: `docs/LAUNCH_PLAN.md`.

**Scheduling and publishing engine (already server-side, not browser timers):** a persistent job table (`Job`) with idempotency keys, atomic claiming, exponential backoff, dead-lettering (`dead`), lock-timeout recovery; triggered every minute by an external scheduler (cron-job.org → `/api/jobs/run`, protected by `CRON_SECRET`), plus a daily Vercel cron and an in-app fallback. Publishing writes `PublishAttempt` rows, only marks **Published** on platform confirmation, stores the platform post id and URL, and never double-publishes (state guard + idempotency, covered by `tests/publishing.test.ts`).

## 2. Requirement-by-requirement status

✅ built and verified on staging · 🟡 partly built · ❌ missing · ⛔ blocked on outside credentials or approvals

### Account connection (brief §2)

| Requirement | Status | Notes |
|---|---|---|
| Secure OAuth, server-side encrypted tokens, never sent to the browser | ✅ | `lib/integrations/oauth.ts`, AES-GCM at rest |
| Instagram, Facebook Pages, LinkedIn profiles/pages, YouTube | 🟡⛔ | OAuth flows built; **needs your developer apps** (see LAUNCH_PLAN steps 3–5) |
| X (Twitter) | ❌ | Shown as "Planned". Posting via the X API needs a **paid tier** (Basic, about US$200/month); your decision |
| Name, platform, status, permissions shown; disconnect / reconnect | ✅ | Social accounts page |
| Profile image | ✅ | Stored on connect for LinkedIn, Instagram, Facebook and YouTube (platform image hosts only), shown on Social accounts; falls back to the platform icon (A4) |
| Expired / revoked tokens | ✅ | Refresh where offered, mark expired, notify team, reconnect flow; warning 14 days before access lapses (A4) |
| Publishing capability per account | ✅ | Each account shows publishing, analytics and past-post import with the reason, from the real code paths and granted permissions (A4) |
| No fake connections | ✅ | Real platforms show "Not configured"; demo accounts are labelled and disabled in production |

### Account analysis (brief §3)

| Requirement | Status | Notes |
|---|---|---|
| Historical posts with format, caption, hashtags, time, metrics, engagement rate | 🟡⛔ | Stored per post (`PlatformPost`). **Built for LinkedIn and Instagram** (Instagram: last 180 days, waiting on the Meta app to verify live); Facebook/YouTube import not built (needs apps) |
| Top/low posts, formats, topics, frequency, best times, gaps, repeated content | 🟡 | Audit, analytics, best-time, hashtags, Growth Advisor cover most; "repeated content" and per-post tone/CTA/quality classification missing |
| Measured data vs estimates vs AI recommendations kept apart | ✅ | Confidence levels, sample sizes, "not proof of cause" throughout |
| AI-written account report (brand identity, audience, recommended frequency, formats, hashtags, themes, schedule) | ✅ | "Analyse with AI" on Account audit; built only from the account's measured facts, statements with numbers not in the data are dropped, recommendations labelled as AI (A2) |
| Saved reports | ✅ | `AuditReport`, `Report` tables |

### Strategy and multi-day generation (brief §4–5)

| Requirement | Status | Notes |
|---|---|---|
| Strategy from pillars, goals, results, best times | ✅ | Content plans rotate your pillars or post types and use your best-time windows (A1) |
| Generate 7 / 15 / 30 days of complete posts (caption, hashtags, CTA, platform format, date and time) | ✅ | Content plans: distinct AI topics, full drafts written in the background, progress, retry, bulk send-for-approval / schedule (A1) |
| Platform-specific content, no invented facts, brand voice | ✅ | Prompt rules, claim checks, voice examples, per-platform limits |
| Regenerate one post without the rest | ✅ | Per-field and whole-draft regenerate in the studio |
| Image / video generation | ❌⛔ | Needs file storage (R2) and an image model (Groq has none; e.g. OpenAI or Google Imagen key) |

### Calendar, approval and automation (brief §6, §8)

| Requirement | Status | Notes |
|---|---|---|
| Month / week / list views, drag to reschedule, preview, edit, duplicate, delete, publish now | ✅ | |
| Statuses: Draft, Pending approval, Approved, Scheduled, Publishing, Published, Failed, Cancelled | ✅ | Plus Idea. **"Generated"** would be shown as an AI-assisted draft (no new status needed) |
| Approve / reject with reasons | ✅ | Approvals page, optional per workspace |
| Automation settings: approval mode (default) vs fully automatic with explicit consent and warning | ✅ | Automation page; fully automatic needs a consent checkbox, an owner/admin and a verified email, and is recorded in the audit log (A3) |
| Pause / resume automation, stop all scheduled publishing | ✅ | Posts due during a pause go back to Approved on resume instead of publishing late (A3) |
| Auto-generate the next period on a schedule | ✅ | Plans can continue automatically 3 days before they end; approval mode sends drafts for approval, automatic mode schedules only drafts that pass every check (A3) |

### Publishing (brief §7)

| Requirement | Status | Notes |
|---|---|---|
| Server-side scheduler, works with the browser closed | ✅ | Verified on staging with cron-job.org |
| Timezone-aware, retries + backoff, idempotency, duplicate prevention, dead-letter, manual retry, logs | ✅ | |
| Token expiry handling | ✅ | |
| Rate-limit handling (Retry-After) | ✅ | LinkedIn `Retry-After` sets the minimum wait (capped at 6 hours) (A5) |
| Never publish unfilled AI placeholders | ✅ | Blocked at scheduling and again at publish time (A1, A5) |
| Direct publishing: **LinkedIn** | ✅⛔ | Built (text, single and multi-image, profiles and pages); needs your LinkedIn app to enable live |
| Direct publishing: **Instagram** | ✅⛔ | Built (photos, carousels of 2–20, reels; stories use reminders): JPEG conversion, Instagram's shape and length checks before scheduling, video processing waits, never a second post after a lost reply. Needs the Meta app and R2 (with its CORS policy, for uploading videos straight to the bucket) to enable live |
| Direct publishing: **Facebook Pages** | ✅⛔ | Built (text, one photo, several photos in one post, video; reels use reminders): WebP/oversized photos converted to JPEG, mixed video+photo posts refused before scheduling, never a second post after a lost reply. Needs the Meta app's Pages configuration and R2 (for photos and videos) to enable live |
| Direct publishing: YouTube, X | ❌⛔ | Not built; reminder workflow until then |

### Dashboard, analytics, data (brief §9–10, §12)

| Requirement | Status | Notes |
|---|---|---|
| Dashboard, publishing queue and history, failures, approvals, upcoming | ✅ | |
| Publishing activity log with actual time, retries, error, URL per attempt | ✅ | Publishing page log: ran at, scheduled for (late runs flagged), result, error, next retry, link, retry button (A5) |
| Post performance pulled back from platforms | 🟡⛔ | LinkedIn and Instagram (Instagram waiting on the Meta app) |
| Tenant isolation, roles, audit log, encrypted credentials, validation | ✅ | |
| Unit + integration tests | ✅ | 323 tests |
| End-to-end publishing test against a fake platform API | ✅ | Fake LinkedIn API: plan → approval → schedule → scheduler → Published with link, plus duplicate runs, 429 with Retry-After, 503, expired and refreshed tokens, image posts (A6), and never posting twice: a lost reply, a 504, a lost database write after LinkedIn's confirmation, a retry LinkedIn refuses as a duplicate, slow image uploads. Fake Instagram API: photo, PNG conversion, carousel, reel processing, lost reply, daily limit, failed video, expired token |
| Docs: env vars, OAuth, scheduler, deployment | ✅ | `docs/deployment.md`, `docs/linkedin-setup.md`, `docs/LAUNCH_PLAN.md` |

## 3. Plan

Work splits into what can be built **now** and what needs **your accounts**. The brief's acceptance test (connect a real account → generate N days → approve → auto-publish → platform confirms) can be met first on **LinkedIn**, because its publishing adapter is already built: it only needs the LinkedIn app (about 20 minutes, LAUNCH_PLAN step 3).

### Phase A — build now (no outside accounts needed) — ✅ done

All six items are built, tested and live on staging (`rf-media-staging.vercel.app`, branch `initial-platform`):

| # | Item | Where to find it | Commits | Tested on staging |
|---|---|---|---|---|
| A1 | Content plans | Create → Content plans (`/app/studio/plan`) | 1c951b4, f3e0ff9, 91c4145 | 7-day plans with Groq; rate-limit waiting; placeholder block on bulk schedule |
| A2 | AI account report | Account audit → "Analyse with AI" | d26bcab | Report on the demo Instagram account, numbers matched the audit |
| A3 | Automation settings | Create → Automation (`/app/automation`) | 5ddcd7a | Pause / resume; auto-continue covered by tests (needs a plan near its end) |
| A4 | Account capabilities | Social accounts | bf4585c | Demo accounts; real states and pictures need a real connection |
| A5 | Publishing log + rate limits | Publishing → Publishing log | 8f3e31c | Log shows existing attempts; Retry-After covered by tests |
| A6 | End-to-end tests | `tests/e2e-publishing.test.ts` | c19ad6f | Test-only |

Fixes found while testing A1–A5 on staging: drafts now wait out AI rate limits instead of failing; AI topics may not invent offers, events, partnerships or customer stories; posts with unfilled `[placeholders]` can't be scheduled or published; Unicode hyphens no longer slip past claim checks; a post due just before a pause is no longer stuck after resuming.

Original acceptance criteria:

| # | Item | Acceptance criteria |
|---|---|---|
| A1 | **Multi-day content plan generator** | Choose account(s), 7 / 15 / 30 days, start date, posts per day, categories mix, objective, format, tone, language, hashtag preference, time slots. Creates complete AI drafts (title, category, caption, hashtags, CTA, platform format, date and time, explanation), spread across best-time slots, no duplicate topics, saved as one plan. Shows progress, tolerates partial failures, respects the AI quota. Each post can be edited or regenerated alone |
| A2 | **AI account report** | "Analyse with AI" on an account produces a saved report: overview, brand identity, audience, what works and what doesn't (from measured data), recommended frequency, formats, hashtags, themes and schedule. Every number comes from the data; AI recommendations are labelled as such; missing platform data is explained |
| A3 | **Automation settings** | Mode A "approval required" (default) vs Mode B "fully automatic" behind an explicit confirmation with a warning, logged in the audit log. Pause / resume, "stop all scheduled publishing" (moves scheduled posts back to approved), auto-generate the next period on a schedule (Mode B schedules it; Mode A sends it for approval) |
| A4 | **Account capabilities** | Profile image stored and shown; each account states what works now: direct publishing, reminder only, or analytics import, and why |
| A5 | **Publishing log + rate limits** | A log view of every attempt (account, platform, post, scheduled vs actual time, status, error, retry count, URL) with retry; honour `Retry-After` on 429 |
| A6 | **End-to-end test with a fake LinkedIn API** | Plan → approve → schedule → scheduler run → adapter call → Published with URL; plus duplicate run, 429, expired token and failure-then-retry cases |

### Phase B — needs your developer apps (LAUNCH_PLAN steps 3–5)

| # | Item | Needs |
|---|---|---|
| B1 | Verify LinkedIn live publishing and turn it on | LinkedIn app |
| B2 | Instagram + Facebook: profile, post history and insights import, direct publishing (images, carousels, reels), then App Review. **Instagram built** (7 November); **Facebook Page publishing built** (11 November); live checks and Facebook insights import remain | Meta app + tester accounts; R2 for images |
| B3 | YouTube: channel and video import, analytics, uploads | Google OAuth client + test channel; R2 |
| B4 | X: only if you choose the paid API tier | X developer account, paid plan |

### Phase C — needs storage and an image model

| # | Item | Needs |
|---|---|---|
| C1 | AI image generation for posts (optional per plan), stored in the media library and labelled AI-generated | R2 + an image model key (your choice of provider) |

## 4. Decisions needed from you

1. ~~Start Phase A with A1?~~ Done: Phase A is complete.
2. **X:** worth the paid API tier, or leave it as "planned"?
3. **Image generation provider:** OpenAI, Google, or none for now.
4. **Fully automatic mode:** allow it on every plan, or only Growth/Agency? *Currently available on every plan; restricting it is a one-line change.*

**Next step on your side:** create the LinkedIn app (LAUNCH_PLAN step 3, about 20 minutes). That unlocks B1: verifying real LinkedIn publishing, which the A6 tests already exercise against a fake LinkedIn, and meeting the brief's acceptance test with a real account. Start the Meta and Google apps (steps 4–5) early too; their reviews take weeks.
