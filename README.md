# RF Media — AI Social Media Growth & Revenue Platform

A SaaS web app that helps businesses and creators **audit → plan → create → schedule/publish → measure → improve** their social media, with AI assistance. Built from `AI_Social_Media_Growth_App_PRD.md` (the product source of truth).

## Stack

- **Next.js 15** (App Router, server components + server actions), **TypeScript**, **Tailwind CSS v4**
- **Prisma** ORM — SQLite locally, PostgreSQL for staging/production
- **Zod** validation on every form and API input
- **Radix UI** primitives (accessible dialogs, menus, tooltips, tabs), **Lucide** icons, **Recharts**
- **Anthropic Claude** (`@anthropic-ai/sdk`) for content generation, server-side only
- **Vitest** unit and integration tests

## Getting started

```bash
npm install
cp .env.example .env        # then fill ENCRYPTION_KEY and CRON_SECRET (see comments)
npx prisma migrate dev      # creates prisma/dev.db and applies migrations
npm run db:seed             # optional: demo workspace (local only)
npm run dev                 # http://localhost:3000
npm run worker              # in a second terminal: runs scheduled publishing & syncs
```

Demo login after seeding (local only): `demo@rfmedia.test` / `DemoLocal2026`.

In local development, emails (verification, password reset, invitations) are written to the **dev outbox** at `/dev/outbox` instead of being sent.

## Scripts

| Script | Purpose |
|---|---|
| `npm run dev` | Development server |
| `npm run build` / `start` | Production build / server |
| `npm run lint` | Type-check (`tsc --noEmit`) |
| `npm test` | Unit + integration tests (uses a throwaway `prisma/test.db`) |
| `npm run db:migrate` / `db:deploy` | Create / apply migrations |
| `npm run worker` | Polls `POST /api/jobs/run` every 30 s |

## Environments

`APP_ENV` = `local` | `staging` | `production`.

- **Local:** SQLite (`prisma/schema.prisma`, `prisma/migrations`) and files in `storage/`.
- **Staging/production:** PostgreSQL (generated `prisma/postgres/schema.prisma` with its own migrations) and file storage: a private Vercel Blob store, or an S3-compatible bucket. The server refuses to start with local-only settings. **Deployment guide: [docs/deployment.md](docs/deployment.md)** (Vercel or Docker/Railway).
- **Uploads:** files up to 4 MB go through the app (`POST /api/media`). Larger ones go straight from the browser to storage through a link signed for that one file (`/api/media/direct/start` and `/finish`, `lib/direct-upload.ts`), because Vercel refuses requests over 4.5 MB. Vercel Blob needs no setup for this; an S3/R2 bucket needs a CORS policy allowing `PUT`, `GET` and `HEAD` from the site (`GET` for the Photo and Video makers; see the deployment guide). The app shows a stored file by sending the browser to a short-lived link for it (`/api/media/[id]`). Uploading needs a verified email address, and both ways count against the storage limits and upload allowances in `lib/storage-quota.ts`.
- There are no demo accounts or sample data: every number comes from a connected account. Simulated checkout (when Razorpay isn't set up) is disabled when `APP_ENV=production`.
- Health check: `GET /api/health`. Scheduler: call `/api/jobs/run` every minute with `Authorization: Bearer $CRON_SECRET` (Vercel Cron, a cron service, or `npm run worker`).
- CI (`.github/workflows/ci.yml`) runs typecheck, tests and build on SQLite, and migrations, drift check, tests and build on PostgreSQL.

## Required configuration

| Variable | Needed for | Notes |
|---|---|---|
| `DATABASE_URL` | everything | |
| `ENCRYPTION_KEY` | OAuth token encryption (AES-256-GCM) | 32 random bytes, base64 |
| `CRON_SECRET` | job runner endpoint | long random string |
| `APP_URL` | links in emails, OAuth redirects | |
| `ANTHROPIC_API_KEY`, `XAI_API_KEY` or `GROQ_API_KEY` | AI content generation | Anthropic (`AI_MODEL`, default `claude-opus-5-5`), xAI Grok (`XAI_MODEL`, default `grok-4.7`) or Groq (`GROQ_MODEL`, default `openai/gpt-oss-120b`). Used in that order when several are set; `AI_PROVIDER` overrides. Without either, the studio uses a clearly labelled offline template generator |
| `RESEND_API_KEY`, `EMAIL_FROM` | real email delivery | otherwise dev outbox |
| `META_APP_ID/SECRET`, `INSTAGRAM_CONFIG_ID`, `INSTAGRAM_API_VERSION` | Instagram | Unified login (Facebook Login for Business with an Instagram configuration): any professional account, no Facebook Page needed. See [docs/instagram-setup.md](docs/instagram-setup.md). Meta App Review is needed before customers' accounts can connect |
| `META_APP_ID/SECRET`, `FACEBOOK_CONFIG_ID` (or `FACEBOOK_LOGIN=classic`) | Facebook Pages | Same Meta app as Instagram, with a second Facebook Login for Business configuration (user access tokens, Pages). Until `FACEBOOK_CONFIG_ID` is set, the Facebook Page card shows Not configured; apps with the classic Facebook Login product set `FACEBOOK_LOGIN=classic` instead. See [docs/facebook-setup.md](docs/facebook-setup.md). Meta App Review is needed for `pages_manage_posts` |
| `LINKEDIN_CLIENT_ID/SECRET`, `LINKEDIN_PRODUCTS`, `LINKEDIN_API_VERSION` | LinkedIn | See [docs/linkedin-setup.md](docs/linkedin-setup.md). Scopes are requested per approved product |
| `FEATURE_PUBLISHING_PLATFORMS` | direct publishing | comma list of platforms whose publishing was verified in this environment, e.g. `linkedin,instagram,facebook`. Others use the reminder workflow. Instagram and Facebook photo/video posts also need `STORAGE_DRIVER=vercel-blob` or `s3`: they download media from signed links |
| `STORAGE_WORKSPACE_LIMIT_MB`, `STORAGE_OWNER_LIMIT_MB`, `STORAGE_TOTAL_LIMIT_MB` | file storage limits | MB one workspace may store (default 500), all the workspaces one person owns together (default 500 with `vercel-blob`; otherwise no limit), and all workspaces together (default 900 with `vercel-blob`, whose Hobby store holds 1 GB; otherwise no limit). One person can also have at most 350 MB of uploads on their way. `0` turns a limit off. Uploads past a limit are refused; the job runner deletes unfinished uploads and retries failed deletes. See [docs/deployment.md](docs/deployment.md#storage-limits-and-cleanup) |
| `STORAGE_MONTHLY_UPLOADS` | upload allowance | Uploads all workspaces together may start in any 30 days (default 1500 with `vercel-blob`, whose Hobby store takes 2,000 a month; otherwise no limit); each person may start a fifth of it. `0` turns it off. Each person can also start 200 uploads an hour |
| `RAZORPAY_KEY_ID/SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `RAZORPAY_PLAN_<PLAN>_<INTERVAL>` | billing | otherwise simulated checkout in non-production |

OAuth redirect URI to register with each provider: `${APP_URL}/api/oauth/<platform>/callback`.

## Mobile app (installable web app)

RF Media is mobile-first and installs as a web app (PWA) on Android and iOS. The PRD defers native apps until the responsive web app is validated.

- **Install:** Android (Chrome): menu ⋮ → *Install app*. iPhone (Safari): Share → *Add to Home Screen*. It opens full-screen from the home-screen icon, with shortcuts to Create post, Calendar and Analytics.
- **Phone UX:** bottom tab bar (Home, Calendar, Create, Analytics, More), bottom-sheet dialogs, 44px touch targets, 16px form text (no iOS zoom on focus), safe-area padding for notches and the home indicator.
- **Files:** `app/manifest.ts`, `app/icon.svg`, `app/apple-icon.png`, `public/icons/*`, `components/shell/mobile-nav.tsx`.

## Architecture overview

```
app/(marketing)/      Public site: landing, features, use cases, pricing, sample report, FAQ, contact, legal
app/(auth)/           Sign in/up, password reset, email verification
app/onboarding/       Progressive onboarding wizard
app/app/              Authenticated app (one folder per module, co-located server actions)
app/api/              OAuth start/callback, media upload/serve, job runner, billing webhook
app/l/[code]          Tracked-link redirect (privacy-preserving click log)
lib/                  Domain logic: auth, workspace access control, permissions, platforms, AI,
                      analytics (metrics, best-time, audit), jobs, integrations, billing, time
components/           Design system (components/ui), shell, charts, shared domain components
prisma/               Schema, migrations, seed
tests/                Vitest unit + integration tests
```

### Security & tenancy

- Sessions: random token in an httpOnly cookie; only its SHA-256 hash is stored.
- Every page calls `requireWorkspace(permission)` and every mutation goes through `workspaceAction(permission, schema, handler)` (`lib/action.ts`). Membership is re-checked against the database on each request; all queries filter by `workspaceId`.
- Roles: owner, admin, editor, approver, analyst, client (`lib/permissions.ts`).
- OAuth tokens are encrypted at rest; disconnecting deletes them. OAuth `state` is bound to the browser and workspace.
- Secrets never reach the browser; AI, social APIs and billing run server-side only.
- Rate limits on sign-in, sign-up, reset, invitations and contact; webhook signatures are verified with timing-safe comparison; webhooks are idempotent.

### Publishing pipeline

Scheduling enqueues a durable job (`Job` table) keyed by `publish:<contentId>:<scheduledAt>`. The runner atomically claims jobs, then moves content `scheduled → publishing` with a conditional update, so concurrent runners or retries can never publish twice (covered by `tests/publishing.test.ts`). Rescheduled posts make old jobs no-ops. Failures retry with exponential backoff, then mark the post **failed** with an explanation and notify the team. A post is only marked **published** when the platform returns a post ID. Instagram publishes in steps (upload, video processing, publish): each step is saved on the post, so a retry picks up where the last one stopped, and waiting for a video doesn't use up a retry. Where direct publishing isn't verified or supported, the post goes through the **reminder workflow**: at the scheduled time the team is notified with the content ready to copy, and marks it published manually.

### Time zones

Each post runs on one clock: its account's own time zone when one is set, otherwise the workspace's (`postZone` in `lib/time.ts`). New accounts follow the workspace. Scheduling, recurring posts, content plans, the late-post safeguard, best times and suggested times all use that zone, and dates step by local calendar days, so 10:00 stays 10:00 across daylight-saving changes. Lists and the calendar show workspace time, with a post's own local time beside it when the zones differ. Changing a zone never moves posts already scheduled.

### Metrics & recommendations

- Formulas live in `lib/analytics/metrics.ts` and are shown in the UI (engagement rate = Σ engagements ÷ Σ reach × 100).
- Best time to post (`lib/analytics/best-time.ts`): timezone-normalised, weekday × 3-hour windows, median relative to the account's own median, recency-weighted, minimum sample per window, explicit "not enough data" state.
- Audit (`lib/analytics/audit.ts`): transparent score components with weights and methods; components without data are excluded; findings carry evidence, priority, effort and confidence; data coverage is listed.

## Integration status (honest)

| Area | Status |
|---|---|
| OAuth connect (Meta, LinkedIn) | Implemented; requires your OAuth app credentials and platform review |
| Profile identification after connect | Implemented (LinkedIn userinfo, Facebook Pages, Instagram professional accounts) |
| Direct publishing | **LinkedIn**: text, single-image and multi-image posts for profiles and Company Pages. **Instagram**: photos, carousels (2–20) and reels, with JPEG conversion and Instagram's checks before scheduling ([setup guide](docs/instagram-setup.md)). **Facebook Pages**: text posts, one photo, several photos in one post, and videos ([setup guide](docs/facebook-setup.md)). All behind `FEATURE_PUBLISHING_PLATFORMS`. Formats a platform can't publish directly use the reminder workflow |
| Analytics import | **LinkedIn**: daily metrics, per-post stats, Company Page posts and follower history (see the setup guide for which LinkedIn approvals each needs). **Instagram**: posts and reels from the last 180 days with their insights, daily reach, views and followers. Facebook Pages: not yet — sync verifies the connection and says so. |
| Token refresh | Automatic when the provider issues refresh tokens; otherwise owners are warned a week before expiry |
| Competitor data | Team-logged public observations only (no scraping, no private data) |
| Billing | Razorpay subscription boundary + webhook implemented; requires plan IDs; simulated checkout outside production |
| Email | Resend when configured; dev outbox otherwise |
| MFA, OAuth sign-in (Google) | Not yet implemented |

## Testing

```bash
npm test
```

Covers metric formulas, best-time estimation, audit scoring, permissions, token encryption, UTM building, billing webhook transitions and signature verification, content safety checks, platform validation, timezone/DST conversion, weekly planning, input validation, and publishing idempotency against a real database. LinkedIn, Instagram and Facebook Page publishing run end to end against stand-ins for their APIs (`tests/helpers/fake-linkedin.ts`, `tests/helpers/fake-instagram.ts`, `tests/helpers/fake-facebook.ts`).
