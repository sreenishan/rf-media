# RF Media — Launch setup plan

_November 2026. Everything that can be built without outside accounts is done and running on staging. This plan covers what's left before real customers can use RF Media: the outside accounts only the business owner can create, then the code work some of them unlock._

## At a glance

| # | Step | Who | Your time | Waiting time | What it unlocks |
|---|---|---|---|---|---|
| 0 | Swap the admin email | You | 5 min | — | Your own access to `/admin` |
| 1 | Email (Resend) | You, then me to check | 20 min | DNS: minutes–24 h | Sign-up verification, password reset, invites, weekly digest |
| 2 | File storage (Vercel Blob, free) | You, then me to check | 10 min | — | Image/video uploads, Instagram and Facebook posts, AI images later |
| 3 | LinkedIn app | You, then me to verify publishing | 20 min | Extra products: days–weeks | Real LinkedIn connect, analytics and auto-publishing |
| 4 | Meta app (Instagram + Facebook) | You, then **code work by me**, then you submit review | 1 h + review prep | Business verification + app review: 1–4 weeks | Real Instagram/Facebook connect, then analytics and publishing |
| 5 | Google / YouTube | You, then **code work by me** | 45 min | Google verification: 1–6 weeks | YouTube connect, then analytics and uploads |
| 6 | Payments (Razorpay) | You, then me to test | 1 h | KYC/activation: 2–7 days | Real subscriptions after the free trial |
| 7 | Production environment | Together | 1–2 h | — | A separate live site for customers |
| 8 | Pre-launch checks and pilot | Together | 1–2 h | 2–4 week pilot | Launch with confidence |

**Order:** do 1 and 2 first (quick, and they unblock everything else). **Start 4 and 5 on day one** even though they come later in the list, because their reviews take weeks. Do 6 once the business is ready to take payments, and 7 just before inviting customers.

**Honest status:** LinkedIn and Instagram have analytics import and direct publishing built, tested against stand-ins for their APIs; each needs its developer app to be verified live. Facebook Pages have direct publishing built (text, photos, videos) and can connect; their insights import isn't built yet. YouTube can connect, but importing and publishing for it are **not built yet** (see the README's status table). Until a platform's publishing is verified and switched on, it uses the **reminder workflow**: RF Media notifies you at the scheduled time with the post ready to paste.

All settings below are added in **Vercel → project → Settings → Environment Variables** (for staging: `rf-media-staging`). Each change needs a redeploy (or the next push) to take effect.

---

## 0. Swap the admin email (5 minutes, today)

1. Vercel → `rf-media-staging` → Environment Variables → edit `SUPERADMIN_EMAILS`.
2. Replace the test address with your own sign-in email (comma-separate several people).
3. Redeploy, sign in with that email (it must be verified), open `/admin`.

## 1. Email with Resend (about 20 minutes)

Without this, sign-up verification, password resets, team invites and the weekly digest only reach the dev outbox.

1. Sign up at **resend.com** (free tier: 3,000 emails/month).
2. **Domains → Add domain**: use a subdomain you control, e.g. `mail.rfmedia.in`.
3. Add the DNS records Resend shows (SPF, DKIM, and the MX for the subdomain) at your domain registrar. Wait until Resend shows **Verified**.
4. **API Keys → Create** with "Sending access" only.
5. In Vercel set:

| Setting | Value |
|---|---|
| `RESEND_API_KEY` | the key from step 4 |
| `EMAIL_FROM` | `RF Media <no-reply@mail.rfmedia.in>` (must use the verified domain) |

6. Redeploy. **I'll check:** a new sign-up gets the verification email, password reset works, and the startup log shows `email=resend`. `/dev/outbox` then stops receiving mail.

## 2. File storage with Vercel Blob (about 10 minutes, free)

Without this, images and videos can't be uploaded, so Instagram and Facebook photo and video posts can't be scheduled.

**Vercel Blob** comes with the Vercel Hobby plan the site already uses: no card, and it never charges. Each month it includes 1 GB of stored files (roughly 300 phone photos, fewer with videos), 10 GB of downloads, 2,000 uploads and 10,000 uncached reads. If a limit is exceeded, Vercel doesn't bill: the store stops working for 30 days, and Vercel emails you as you get close. Deleting files you no longer need from the Media library frees space.

1. In Vercel, open the **rf-media-staging** project → **Storage** → **Create** → **Blob**.
2. Name it `rf-media-staging-files` and set access to **Private**. RF Media keeps files private: people see them in the app after signing in, and Instagram and Facebook get links that expire.
3. Connect it to the project for **Production** and **Preview**, and tick **Add a read-write token env var to this connection**. RF Media signs in with Vercel's automatic OIDC token; the read-write token is the fallback, and lets the store be used from your own computer.
4. In the project's environment variables, set `STORAGE_DRIVER` to `vercel-blob`.
5. Redeploy. **I'll check:** uploading a photo and a large video in the Media library, attaching them to an Instagram post, and scheduling it.

There's no CORS setting to add: Vercel accepts uploads from the browser for files over 4 MB (most videos), which can't pass through the app. For production, create a separate store connected to the production project.

**Prefer an S3-compatible bucket?** Cloudflare R2 (free up to 10 GB), AWS S3 or Backblaze B2 work with `STORAGE_DRIVER=s3`: see [deployment.md](deployment.md#file-storage-with-an-s3-compatible-bucket).

## 3. LinkedIn app (about 20 minutes, plus approvals)

Follow **[docs/linkedin-setup.md](linkedin-setup.md)**, which is already written for this. In short:

1. Create a LinkedIn **Company Page** (if you don't have one) and an app at **developer.linkedin.com** linked to it.
2. Add products **Sign In with LinkedIn using OpenID Connect** and **Share on LinkedIn** (instant).
3. Add the redirect URL `https://rf-media-staging.vercel.app/api/oauth/linkedin/callback` (and later the production one).
4. Set `LINKEDIN_CLIENT_ID`, `LINKEDIN_CLIENT_SECRET`, `LINKEDIN_PRODUCTS=share`.
5. Request **Community Management API** (Company Pages and their analytics) and **member analytics** when ready; these need LinkedIn's approval.
6. **I'll check:** connecting a real profile, then publishing a test post. Once it works, set `FEATURE_PUBLISHING_PLATFORMS=linkedin` so scheduled LinkedIn posts publish automatically.

## 4. Meta app for Instagram, then Facebook (start on day one)

This has the longest wait, and Meta's review needs a working demo.

**Instagram (about 30 minutes):** new Meta apps only get **Unified login** (Facebook Login for Business with an Instagram configuration), and RF Media uses it: any Business or Creator account can connect, signing in with Instagram or Facebook, with no Facebook Page needed. Follow **[docs/instagram-setup.md](instagram-setup.md)**. In short:
1. **developers.facebook.com → Create app** → use case **Manage messaging & content on Instagram** only → connect the business portfolio.
2. **API setup with Unified login** → create a configuration (add `instagram_manage_insights`) → Redirect URL `https://rf-media-staging.vercel.app/api/oauth/instagram/callback` → add your Instagram account as an Instagram Tester.
3. Set `META_APP_ID`, `META_APP_SECRET` and `INSTAGRAM_CONFIG_ID`.

**Staging's app:** "RF Media Social" (app ID 1339024052638493), managed by Rapdfly Private Limited.

**Built:** connecting; importing posts and reels with reach, views, likes, comments, saves and shares, and daily reach and views; and publishing photos, carousels and reels (stories use reminders). **I'll check:** connecting your real account on staging, then, once file storage (step 2) exists, publishing a photo, a carousel and a reel to it. After that, set `FEATURE_PUBLISHING_PLATFORMS=linkedin,instagram` so scheduled Instagram posts publish automatically. Reel videos are usually over Vercel's 4.5 MB limit, so the browser uploads them straight to file storage (step 2). **Facebook Pages (about 20 minutes, same app):** publishing is built. Add the Pages use case and a second login configuration (user access tokens, Pages), set `FACEBOOK_CONFIG_ID`, and add the redirect `…/api/oauth/facebook/callback`. Follow **[docs/facebook-setup.md](facebook-setup.md)**. **I'll check:** connecting a test Page, then publishing a text post, a photo, three photos and a video to it, before you add `facebook` to `FEATURE_PUBLISHING_PLATFORMS`.

**Before customers can connect (start early):**
1. Create a **Meta Business portfolio** at business.facebook.com, complete **Business verification** (business documents; takes days) and connect it to the app.
2. Add the **Privacy Policy URL** (`https://<site>/privacy`), **Terms URL** (`/terms`) and the data deletion and deauthorize URLs (to be built).
3. Submit **App Review** for `instagram_basic`, `instagram_manage_insights` and `instagram_content_publish`; Facebook Pages needs `pages_show_list`, `pages_read_engagement`, `pages_manage_posts` and `publish_video` (and `read_insights` once Page insights import is built). Each needs a written use case and a screencast; I'll prepare the text and a shot list. After approval, switch the app to **Live**.

## 5. Google Cloud for YouTube (start on day one)

1. **console.cloud.google.com** → new project `rf-media`.
2. Enable **YouTube Data API v3** and **YouTube Analytics API**.
3. **OAuth consent screen**: External; app name, logo, privacy and terms URLs, your domain; add scopes `youtube.readonly`, `yt-analytics.readonly`, `youtube.upload`; add yourself as a test user.
4. **Credentials → OAuth client ID** (Web): redirect URI `https://rf-media-staging.vercel.app/api/oauth/youtube/callback`.
5. Set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`.
6. **Me:** build YouTube analytics import and uploads with your test channel.
7. **You:** submit the consent screen for **verification** (`youtube.upload` is a sensitive scope; Google asks for a demo video). Until verified, only listed test users can connect.

## 6. Payments with Razorpay (about 1 hour, plus activation)

1. Sign up at **razorpay.com** and complete **KYC / account activation** (PAN, bank account, business details; 2–7 days).
2. In **Test mode** first: **Subscriptions → Plans**, create six plans matching the pricing page:

| Setting | Plan |
|---|---|
| `RAZORPAY_PLAN_STARTER_MONTHLY` / `_ANNUAL` | ₹699 / month · ₹6,990 / year |
| `RAZORPAY_PLAN_GROWTH_MONTHLY` / `_ANNUAL` | ₹1,999 / month · ₹19,990 / year |
| `RAZORPAY_PLAN_AGENCY_MONTHLY` / `_ANNUAL` | ₹4,999 / month · ₹49,990 / year |

3. **Settings → API Keys**: set `RAZORPAY_KEY_ID` and `RAZORPAY_KEY_SECRET`.
4. **Settings → Webhooks**: URL `https://rf-media-staging.vercel.app/api/billing/webhook`, a strong secret as `RAZORPAY_WEBHOOK_SECRET`, events `subscription.*` and `payment.failed`.
5. **I'll check:** upgrading from the trial with a Razorpay test card, the plan activating via the webhook, cancelling, and a failed payment entering the grace period. Then repeat steps 2–4 with **Live** keys for production.

Prices are marked "introductory" on the site; confirm them (and GST handling with your accountant) before going live.

## 7. Production environment (1–2 hours, just before launch)

Keep staging for testing; customers get a separate site with its own database and secrets.

1. **Vercel:** create a second project `rf-media-production` from the same repo. **Upgrade it to Vercel Pro (about $20/month):** the free Hobby plan doesn't allow commercial use, and Pro also allows every-minute cron jobs.
2. **Neon:** a separate production database; set `DATABASE_URL` (use the **direct, non-pooled** connection string as `DATABASE_URL` for migrations if possible).
3. **Domain:** point your domain (e.g. `app.rfmedia.in`) at the production project; set `APP_URL` to it.
4. **New secrets** (never reuse staging's): `ENCRYPTION_KEY` (32 random bytes, base64), `CRON_SECRET` (24+ random characters).
5. Set `APP_ENV=production`. This turns off demo accounts, simulated publishing and simulated checkout, and the server refuses to start with unsafe settings (see [docs/deployment.md](deployment.md)).
6. Copy the rest: AI key, Resend, file storage (a separate Blob store connected to the production project), LinkedIn/Meta/Google (add the **production redirect URLs** in each provider), Razorpay **live** keys and webhook URL, `SUPERADMIN_EMAILS`.
7. **Scheduler:** a second cron-job.org job calling `https://<prod-domain>/api/jobs/run` every minute with the production `CRON_SECRET`. Confirm the Scheduler card on `/admin` says **Healthy**.

## 8. Pre-launch checks and pilot

- [ ] **Privacy page:** add a "Deleting your data" section (Meta requires it) and review privacy/terms text with a lawyer, especially around social account data and India's DPDP Act.
- [ ] **Run through the user guide** on production with a fresh account: sign-up email, setup, connect LinkedIn, upload an image, generate, schedule, publish, check analytics.
- [ ] **Delete staging test data** you don't need (test leads, campaigns, the Chennai Florist workspace, the paused health-check webhook).
- [ ] **Pilot:** invite 5–10 local businesses for 2–4 weeks; watch `/admin` for failed jobs and ask for weekly feedback.
- [ ] **Monitoring:** turn on cron-job.org failure emails and Vercel's deployment notifications.

## What I need from you to start

Tell me when each of these exists and I'll take it from there:

1. Resend API key and verified sending domain (step 1)
2. A private Blob store connected to the project (step 2)
3. LinkedIn app credentials (step 3)
4. Meta app ID with you as a tester, plus a test business Instagram account (step 4)
5. Google OAuth client with you as a test user, plus a test YouTube channel (step 5)

Enter secrets directly in Vercel rather than in chat.
