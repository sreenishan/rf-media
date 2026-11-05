# AI analysis & automated posting — Phase 1 analysis and plan

_November 2026. Response to the "Master Implementation Prompt: AI-Powered Social Media Account Analysis & Automated Posting". Phase 1 = repository analysis; no code was changed for it._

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
| **Profile image** | ❌ | Not stored yet; small addition |
| Expired / revoked tokens | ✅ | Refresh where offered, mark expired, notify team, reconnect flow |
| Publishing capability per account | 🟡 | Logic exists (`publishRoute`: direct / reminder / simulated); not shown clearly per account |
| No fake connections | ✅ | Real platforms show "Not configured"; demo accounts are labelled and disabled in production |

### Account analysis (brief §3)

| Requirement | Status | Notes |
|---|---|---|
| Historical posts with format, caption, hashtags, time, metrics, engagement rate | 🟡⛔ | Stored per post (`PlatformPost`). **Real import only for LinkedIn**; Instagram/Facebook/YouTube import not built (needs apps) |
| Top/low posts, formats, topics, frequency, best times, gaps, repeated content | 🟡 | Audit, analytics, best-time, hashtags, Growth Advisor cover most; "repeated content" and per-post tone/CTA/quality classification missing |
| Measured data vs estimates vs AI recommendations kept apart | ✅ | Confidence levels, sample sizes, "not proof of cause" throughout |
| **AI-written account report** (brand identity, audience, recommended frequency, formats, hashtags, themes, schedule) | ❌ | Audit is rule-based; no AI narrative report yet |
| Saved reports | ✅ | `AuditReport`, `Report` tables |

### Strategy and multi-day generation (brief §4–5)

| Requirement | Status | Notes |
|---|---|---|
| Strategy from pillars, goals, results, best times | 🟡 | "Plan a week" proposes **titles only**, added as Ideas |
| **Generate 7 / 15 / 30 days of complete posts** (caption, hashtags, CTA, platform format, date and time) | ❌ | **Biggest gap.** Single-post generation, repurposing and recurring posts exist; no multi-day generator |
| Platform-specific content, no invented facts, brand voice | ✅ | Prompt rules, claim checks, voice examples, per-platform limits |
| Regenerate one post without the rest | ✅ | Per-field and whole-draft regenerate in the studio |
| Image / video generation | ❌⛔ | Needs file storage (R2) and an image model (Groq has none; e.g. OpenAI or Google Imagen key) |

### Calendar, approval and automation (brief §6, §8)

| Requirement | Status | Notes |
|---|---|---|
| Month / week / list views, drag to reschedule, preview, edit, duplicate, delete, publish now | ✅ | |
| Statuses: Draft, Pending approval, Approved, Scheduled, Publishing, Published, Failed, Cancelled | ✅ | Plus Idea. **"Generated"** would be shown as an AI-assisted draft (no new status needed) |
| Approve / reject with reasons | ✅ | Approvals page, optional per workspace |
| **Automation settings**: approval mode (default) vs fully automatic with explicit consent and warning | ❌ | Only the "require approval" switch exists |
| Pause / resume automation, **stop all scheduled publishing** | ❌ | |
| Auto-generate the next period on a schedule | ❌ | |

### Publishing (brief §7)

| Requirement | Status | Notes |
|---|---|---|
| Server-side scheduler, works with the browser closed | ✅ | Verified on staging with cron-job.org |
| Timezone-aware, retries + backoff, idempotency, duplicate prevention, dead-letter, manual retry, logs | ✅ | |
| Token expiry handling | ✅ | |
| **Rate-limit handling (Retry-After)** | 🟡 | Retried with backoff; platform `Retry-After` not read yet |
| Direct publishing: **LinkedIn** | ✅⛔ | Built (text, single and multi-image, profiles and pages); needs your LinkedIn app to enable live |
| Direct publishing: Instagram, Facebook, YouTube, X | ❌⛔ | Not built; reminder workflow until then |

### Dashboard, analytics, data (brief §9–10, §12)

| Requirement | Status | Notes |
|---|---|---|
| Dashboard, publishing queue and history, failures, approvals, upcoming | ✅ | |
| **Publishing activity log** with actual time, retries, error, URL per attempt | 🟡 | Data exists (`PublishAttempt`); no dedicated log view |
| Post performance pulled back from platforms | 🟡⛔ | LinkedIn only |
| Tenant isolation, roles, audit log, encrypted credentials, validation | ✅ | |
| Unit + integration tests | ✅ | 219 tests |
| **End-to-end publishing test** against a fake platform API | 🟡 | Queue tested end to end with demo accounts; a mocked LinkedIn API test is missing |
| Docs: env vars, OAuth, scheduler, deployment | ✅ | `docs/deployment.md`, `docs/linkedin-setup.md`, `docs/LAUNCH_PLAN.md` |

## 3. Plan

Work splits into what can be built **now** and what needs **your accounts**. The brief's acceptance test (connect a real account → generate N days → approve → auto-publish → platform confirms) can be met first on **LinkedIn**, because its publishing adapter is already built: it only needs the LinkedIn app (about 20 minutes, LAUNCH_PLAN step 3).

### Phase A — build now (no outside accounts needed)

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
| B2 | Instagram + Facebook: profile, post history and insights import, direct publishing (images, carousels, reels), then App Review | Meta app + tester accounts; R2 for images |
| B3 | YouTube: channel and video import, analytics, uploads | Google OAuth client + test channel; R2 |
| B4 | X: only if you choose the paid API tier | X developer account, paid plan |

### Phase C — needs storage and an image model

| # | Item | Needs |
|---|---|---|
| C1 | AI image generation for posts (optional per plan), stored in the media library and labelled AI-generated | R2 + an image model key (your choice of provider) |

## 4. Decisions needed from you

1. **Start Phase A with A1 (multi-day generator)?** It's the most visible gap and works today with demo and LinkedIn accounts.
2. **X:** worth the paid API tier, or leave it as "planned"?
3. **Image generation provider:** OpenAI, Google, or none for now.
4. **Fully automatic mode:** allow it on every plan, or only Growth/Agency?
