# Deploying RF Media (staging & production)

Local development uses SQLite and local files. Hosted environments use **PostgreSQL** and remote **file storage**: a private **Vercel Blob** store, or an S3-compatible bucket. The app refuses to start in `staging`/`production` if it's configured with local-only settings, and tells you what's wrong.

Staging and production should be **separate**: separate databases, file stores, secrets, and OAuth apps or redirect URLs.

## What you need

| Piece | Recommended (low cost) | Alternatives |
|---|---|---|
| App hosting | **Vercel** (Option A) or **Railway** (Option B) | Render, Fly.io, any VPS with Docker |
| PostgreSQL | **Neon** (free tier, Singapore region) | Supabase, Railway Postgres, AWS RDS |
| File storage | **Vercel Blob** (free on the Hobby plan, never charges) | Cloudflare R2 (free 10 GB), AWS S3, Backblaze B2 |
| Scheduler (every minute) | Vercel Cron (Pro) / Railway worker | cron-job.org (free) |
| Email (optional) | Resend | — |

## Environment variables

Start from `.env.example`. For staging, set:

```bash
APP_ENV=staging
APP_URL=https://staging.yourdomain.com          # must be https
DATABASE_URL=postgresql://user:pass@host/db?sslmode=require
ENCRYPTION_KEY=...   # node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
CRON_SECRET=...      # node -e "console.log(require('crypto').randomBytes(24).toString('hex'))"
STORAGE_DRIVER=vercel-blob   # a private Blob store connected to the project (Option A, step 2)
# Or an S3-compatible bucket (see "File storage with an S3-compatible bucket"):
# STORAGE_DRIVER=s3
# S3_BUCKET=rf-media-staging
# S3_REGION=auto
# S3_ENDPOINT=https://<account-id>.r2.cloudflarestorage.com   # R2; leave empty for AWS S3
# S3_ACCESS_KEY_ID=...
# S3_SECRET_ACCESS_KEY=...
# Optional storage limits (see "Storage limits and cleanup"):
# STORAGE_WORKSPACE_LIMIT_MB=500
# STORAGE_OWNER_LIMIT_MB=500     # MB for all the workspaces one person owns; the default with vercel-blob, none with s3
# STORAGE_TOTAL_LIMIT_MB=900     # MB for all workspaces; the default with vercel-blob, none with s3
# STORAGE_MONTHLY_UPLOADS=1500   # uploads in any 30 days; the default with vercel-blob, none with s3
# Optional: AI drafts (one of these; order of preference Anthropic, xAI, Groq)
ANTHROPIC_API_KEY=...
XAI_API_KEY=...            # xAI (Grok); model via XAI_MODEL, default grok-4.7
GROQ_API_KEY=...           # Groq; model via GROQ_MODEL, default openai/gpt-oss-120b
RESEND_API_KEY=...
EMAIL_FROM="RF Media <no-reply@yourdomain.com>"
```

- **Never reuse** `ENCRYPTION_KEY` between staging and production. Never change it once real accounts are connected: stored LinkedIn/Meta tokens can't be decrypted with a new key, and users would need to reconnect.
- In **staging**, simulated checkout stays available (labelled). In **production** it is disabled.

## Option A — Vercel + Neon + Vercel Blob (no Docker)

1. **Database:** create a Neon project (region: Singapore, closest to India) and copy the connection string.
2. **Storage:** in the Vercel project → **Storage → Create → Blob**, set access to **Private**, and connect the store to the project (Production and Preview). Tick **Add a read-write token env var to this connection**: the app signs in with Vercel's OIDC token (connecting adds `BLOB_STORE_ID`), and the token is the fallback. Then set `STORAGE_DRIVER=vercel-blob`. Use a separate store for production.

   Files stay private. The app shows each file through a link signed for it, and Instagram and Facebook get links that expire after 2 hours. Files over 4 MB (most videos) are uploaded straight from the browser to the store, because Vercel refuses requests over 4.5 MB; each upload link accepts only that file's type and size, can't replace an existing file, and expires after 15 minutes. No CORS setup is needed. The Hobby plan includes, each month, 1 GB stored, 10 GB downloaded, 2,000 uploads and 10,000 uncached reads. Past a limit Vercel doesn't charge: the store stops working for 30 days (Vercel emails you first), unless the team moves to Pro. So the app keeps stored files under 900 MB in all and 500 MB per workspace and per owner, lets at most 1,500 uploads start in any 30 days, and deletes files it stops using: see [Storage limits and cleanup](#storage-limits-and-cleanup).

   To use an S3-compatible bucket instead, see [File storage with an S3-compatible bucket](#file-storage-with-an-s3-compatible-bucket).
3. **Push the code to GitHub.** The included CI workflow runs tests on SQLite and PostgreSQL on every push.
4. **Vercel → New Project →** import the repo. `vercel.json` pins functions to Singapore (`sin1`), next to the Neon database. Keep the app and database in the same region: every page makes many queries, and a cross-ocean round trip on each makes the app feel slow. `vercel.json` already sets the build command (`npm run build:pg && npm run db:pg:deploy`, which builds against Postgres and applies migrations). Add the environment variables above.
5. **Scheduler:** `vercel.json` runs `/api/jobs/run` once a day (daily analytics sync; allowed on every Vercel plan). Vercel adds `Authorization: Bearer $CRON_SECRET` automatically. Scheduled posts need it more often, from a free job at cron-job.org (or Vercel Pro with a more frequent schedule):
   - URL: `https://staging.yourdomain.com/api/jobs/run`
   - Method: GET, **every 15 minutes** (minutes 0, 15, 30 and 45) on Neon's Free plan. Every call queries the database, and Neon only lets a compute sleep after 5 idle minutes, so calls every minute keep it running around the clock: about 186 CU-hours a month against the Free plan's 100, and the database is suspended until the next month once they're used up (this happened to staging on 22 Nov 2026). Every 15 minutes uses about 61–63 CU-hours. On a paid database (Neon Launch, about $20 a month always on at 0.25 CU), every minute is fine.
   - Header: `Authorization: Bearer <CRON_SECRET>`
   - Notifications: tick "execution of the cronjob fails" (after 3–5 failures) and keep "the cronjob will be disabled because of too many failures" ticked. On the free plan cron-job.org disables a job after more than 25 failures in a row.
   - The `/admin` Scheduler card says **Healthy** while the last call is at most 20 minutes old (`SCHEDULER_GRACE_MINUTES` in `lib/admin.ts`; change it with the schedule).
6. Deploy, then open `https://staging.yourdomain.com/api/health`. It should return `{"ok":true,"env":"staging"}`.

## Option B — Railway with Docker (web + worker + Postgres)

1. Create a Railway project and add a **PostgreSQL** database.
2. Add a service from your GitHub repo. Railway detects the `Dockerfile`. Set the environment variables, using `DATABASE_URL=${{Postgres.DATABASE_URL}}`. Migrations run automatically on start.
3. Add a second service from the same repo, the **worker**:
   - start command: `node scripts/worker.mjs`
   - variables: `APP_URL` (the web service's URL), `CRON_SECRET`, `SKIP_MIGRATIONS=1`
4. Health check path: `/api/health`.

The same image works anywhere Docker runs:

```bash
docker build -t rf-media .
docker run --env-file .env.staging -p 3000:3000 rf-media              # web (applies migrations)
docker run --env-file .env.staging -e SKIP_MIGRATIONS=1 rf-media node scripts/worker.mjs
```

To try the whole production-like stack locally (Docker Desktop needed): copy `.env.example` to `.env.compose`, fill in `ENCRYPTION_KEY` and `CRON_SECRET`, and run `docker compose up --build`.

## Storage limits and cleanup

Every workspace shares one file store, so the app limits what each workspace and each person can use, and keeps the whole store under its plan's limits:

- **One workspace:** `STORAGE_WORKSPACE_LIMIT_MB`, 500 by default.
- **All the workspaces one person owns, together:** `STORAGE_OWNER_LIMIT_MB`, 500 by default with Vercel Blob, so creating more workspaces doesn't get anyone more of the store. Uploads by anyone in those workspaces count. There's no limit by default with an S3/R2 bucket.
- **All workspaces together:** `STORAGE_TOTAL_LIMIT_MB`, 900 by default with Vercel Blob. That leaves room under the Hobby store's 1 GB for the JPEG copies made for Instagram and Facebook, which aren't counted. There's no limit by default with an S3/R2 bucket.
- **One person's uploads on their way:** at most 350 MB at once, in all their workspaces (one 300 MB video and a few photos).

`0` turns a limit off; raise them on Vercel Pro or with a bigger bucket. An upload counts from the moment it starts, at the size the browser gives, before its file arrives, so uploads started at the same time can't get past a limit together. The 350 MB per person keeps sizes that are announced but never sent from taking everyone's room. Past a limit, uploads are refused with a message that says what to do: delete files you no longer need in **Photos & videos** (a workspace's or an owner's limit), wait up to about an hour for unfinished uploads to finish or be cleaned up (a person's), or try again later (the whole store's).

The number of uploads is limited too. Each person can start 200 an hour. `STORAGE_MONTHLY_UPLOADS` limits the uploads that may start in any 30 days: 1,500 by default with Vercel Blob, whose Hobby store takes 2,000 a month (the rest is room for the Instagram and Facebook copies, which aren't counted). Each person can start a fifth of it (300 by default), so no one person can use it up. The store's uploads are counted per day (UTC), and each day's count lasts the 30 days after it, so no 30 days see more than the limit, however Vercel's month falls. An upload refused for lack of room, or that got no upload link, isn't counted, except toward the hour. There's no monthly limit by default with an S3/R2 bucket; `0` turns it off. Uploading also needs a verified email address, as scheduling does.

Files the app stops using are always deleted, by `cleanup_media` jobs that the scheduler runs (`/api/jobs/run`):

- **Uploads nobody finished** (say the page was closed, or the connection dropped) are deleted about 70 minutes after they started, 10 minutes after their upload ticket expires. Until then they count against the limits. When only storage's reply to an upload is lost, the browser asks the app once to add the file anyway.
- **Files deleted from the library** are deleted from storage straight away, with their Instagram and Facebook copies. Any that storage refuses at that moment are left to a job.
- **Deleting a workspace** deletes all its files, 100 per job.

A delete storage refuses is tried again with backoff (1, 4, 16 and 64 minutes, then every few hours), 8 times in all, about 18 hours. A job that still fails shows under failed jobs in the admin dashboard. Cleanup jobs start no new delete after 10 seconds of a minute's run; the rest wait for the next run, so they don't hold up publishing.

## File storage with an S3-compatible bucket

Any S3-compatible bucket works instead of Vercel Blob (Cloudflare R2, AWS S3, Backblaze B2, MinIO), and it's the option outside Vercel. For Cloudflare R2: create a bucket (`rf-media-staging`), then an API token with *Object Read & Write* for that bucket, and set `STORAGE_DRIVER=s3` and the `S3_*` variables above. Then add the bucket's **CORS policy** (bucket → Settings → CORS policy), with the site's address:

```json
[
  {
    "AllowedOrigins": ["https://rf-media-staging.vercel.app"],
    "AllowedMethods": ["GET", "HEAD", "PUT"],
    "AllowedHeaders": ["Content-Type"],
    "MaxAgeSeconds": 3600
  }
]
```

The browser uses the bucket directly in two ways, and the policy allows both:

- **Uploads (`PUT`).** Files over 4 MB (most videos) are uploaded straight from the browser to the bucket, because Vercel refuses requests over 4.5 MB. Without `PUT` the browser blocks those uploads. Smaller files go through the app and work either way.
- **Photos in the Photo and Video makers (`GET`, `HEAD`).** The app shows a file by sending the browser to a link signed for it. The makers draw library photos on a canvas. Photos up to 4 MB are sent by the app itself; larger ones come from a link signed for them, which a canvas can use only when the bucket answers with CORS headers. Without `GET`, a slide with a library photo over 4 MB says the photo couldn't be loaded, and that design can't be saved or downloaded. Thumbnails and previews elsewhere work either way.

If your bucket has the older policy with only `PUT`, add `GET` and `HEAD` to it. A browser that already failed to load a photo may need up to 5 hours (the app's redirect to the bucket is cached that long), or its cached files cleared, to pick up the change. The bucket stays private: each link is signed for one file and expires, after 15 minutes for uploads and 6 hours for viewing.

## First deploy checklist

- [ ] `/api/health` returns ok
- [ ] Sign up, verify email (via Resend, or check the logs), and complete onboarding
- [ ] Upload an image in the Media library, then reload — it should still be there (confirms file storage)
- [ ] Connect an account and schedule a post 2 minutes ahead; it publishes on time (confirms the scheduler)
- [ ] Register `https://staging.yourdomain.com/api/oauth/<platform>/callback` with each OAuth app you use

## Changing the database schema

`prisma/schema.prisma` is the single source of truth.

1. Edit it, then create the local migration: `npx prisma migrate dev --name <change>`.
2. Regenerate the Postgres schema: `npm run db:pg:schema`.
3. Create the Postgres migration. You need any empty Postgres to use as a "shadow" database (e.g. a Neon branch):
   ```bash
   mkdir prisma/postgres/migrations/<timestamp>_<change>
   npx prisma migrate diff --from-migrations prisma/postgres/migrations --to-schema-datamodel prisma/postgres/schema.prisma \
     --shadow-database-url <empty-postgres-url> --script > prisma/postgres/migrations/<timestamp>_<change>/migration.sql
   ```
4. Commit. CI fails if the Postgres schema is out of date or a migration is missing.

## Operations

- **Backups:** Neon, Supabase and Railway take automatic backups. Test a restore before launch.
- **Logs:** start-up prints `[startup] RF Media <env> · storage=… · ai=…`. Job results are returned by `/api/jobs/run`.
- **Rolling back:** redeploy the previous build. Migrations are additive; avoid destructive schema changes without a two-step deploy.
- **Monitoring:** point an uptime monitor at `/api/health`. Adding an error tracker (e.g. Sentry) is recommended before production.

## Error tracking (Sentry, optional)

RF Media reports errors to [Sentry](https://sentry.io) when `SENTRY_DSN` is set. Without it, errors go to the server log only.

1. Create a Sentry account and a project (platform: Next.js). Skip Sentry's setup wizard: the code is already in place.
2. Copy the project's DSN (Settings → Client Keys) and add it as `SENTRY_DSN` in the host's environment variables (Vercel: Settings → Environment Variables), then redeploy. The browser gets the same DSN at build time; a DSN isn't a secret.
3. The server's start-up line then ends with `errors=sentry`.

What's reported: unhandled server errors, errors shown on the error pages, uncaught browser errors, and every `console.error` line on the server, which is how the scheduler, syncs and publishing report failures they've caught. Not sent: request bodies, cookies, IP addresses, performance traces or session replays. Source maps aren't uploaded, so browser stack traces show minified names.

Code: `instrumentation.ts` (server), `instrumentation-client.ts` (browser), `components/error-view.tsx` and `app/global-error.tsx`.
