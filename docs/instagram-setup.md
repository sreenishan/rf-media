# Instagram integration — setup guide

RF Media connects Instagram through Meta's **Instagram API with Unified login**: Facebook Login for Business with an Instagram configuration, calling `graph.facebook.com` (version `v27.0`). People sign in with Instagram or Facebook and share one or more Instagram **professional accounts** (Business or Creator). A Facebook Page isn't needed.

Meta stopped offering "Instagram login" (`graph.instagram.com`) to new apps in 2026; new apps only get Unified login, which is what RF Media uses.

| What | Status | Permission |
|---|---|---|
| Connect (sign in with Instagram or Facebook) | ✅ | `instagram_basic` |
| Posts and reels from the last 180 days (up to 100), with likes and comments | ✅ | `instagram_basic` |
| Each post's reach, views, saves and shares | ✅ | `instagram_manage_insights` |
| Daily reach and views for the last 90 days | ✅ | `instagram_manage_insights` |
| Follower count | ✅ from the day you connect | `instagram_basic` |
| Stories | Not imported | Instagram keeps story stats for only 24 hours |
| Publishing photos, carousels (2–20 photos and videos) and reels | ✅ built, to verify live (section 4) | `instagram_content_publish` |
| Publishing stories | Reminder workflow | — |

Good to know:

- Instagram retired **impressions** in 2025. Its replacement, **views** (times a post was shown or played), fills RF Media's impressions figures.
- Daily numbers follow Instagram's days, which run midnight to midnight **Pacific time**, and can lag by up to 48 hours. The last three days are re-checked on every sync.
- Instagram only reports the current follower count, so the follower chart fills in from the day you connect.
- The connection's token is a "business integration system user" token. By default it **never expires**, so there's nothing to renew. It stops working only if the app is removed from the business (Business settings → Integrations → Connected apps). If a configuration is set to 60-day tokens instead, the account's daily sync **renews the token** once fewer than 50 days are left. It uses Meta's system-user refresh first, then Meta's token management API if the refresh is refused. Owners get a reconnect reminder a week ahead only if renewing keeps failing. A configuration that issues *user* tokens (about 60 days) can't be renewed without signing in again, so owners get the reminder a week before it lapses. If Meta no longer accepts a token, the account is marked **expired** and owners and admins are told to reconnect.

## 1. Set up the Meta app (about 30 minutes)

1. Check the Instagram account is a **professional account**: in the Instagram app, **Settings → Account type and tools → Switch to professional account** (Business or Creator).
2. Go to <https://developers.facebook.com>, log in with Facebook, and register as a developer. (Meta may refuse to verify some Facebook accounts; another person's account can own the app and add you as an admin under **App roles**.)
3. **My Apps → Create app.** Name it without "Instagram", "IG", "FB" or "Meta" (Meta refuses those; staging uses `RF Media Social`). Use case: **Manage messaging & content on Instagram** only.
4. **Connect a business portfolio** (the Instagram setup stays hidden without one). Staging's app is managed by Rapdfly Private Limited.
5. **Use cases → Customise → API setup with Unified login → 1. Configure your app:** create a **configuration**. Keep **Instagram account** as the business asset and, under **Edit permissions**, make sure it includes `instagram_basic`, `instagram_content_publish` and **add `instagram_manage_insights`** (not there by default; without it only posts and like/comment counts import). The ads and messaging permissions it adds by default aren't used. The configuration must be **Instagram Login compatible**, or the Instagram sign-in option doesn't appear.
6. **Redirect URL**: add each environment's address and save:
   - `https://rf-media-staging.vercel.app/api/oauth/instagram/callback`
   - `https://<your-domain>/api/oauth/instagram/callback` (once production exists)

   It must match exactly; check the saved value has no extra slash at the end.
7. **2. Generate access tokens → Add account**: invite your Instagram account as an **Instagram Tester**, then accept it on instagram.com (**Settings → Website permissions → Apps and websites → Tester invites**). While the app is in Development mode, only people with a role on the app can connect.
8. Note the **configuration ID** (from the configuration's details), and the **App ID** and **App secret** (**App settings → Basic**).

## 2. Configure RF Media

In Vercel (never paste secrets into chat or commit them):

```bash
META_APP_ID=...          # App settings → Basic
META_APP_SECRET=...      # App settings → Basic → Show
INSTAGRAM_CONFIG_ID=...  # the configuration's ID (numbers only)
# Optional; this is the default.
INSTAGRAM_API_VERSION=v27.0
```

Redeploy so the new settings take effect.

## 3. Connect and check

**"No eligible accounts were found" with your own account.** Meta doesn't list the shared Instagram account when the Meta app and the account belong to the same business portfolio, although the connection can use it (Business settings → Integrations → Connected apps → your app shows it). Set `INSTAGRAM_FALLBACK_ACCOUNT_IDS` to the account's ID (Business settings → Instagram profiles, e.g. `17841472205701078`), redeploy and connect again. Only IDs the connection can read are added. Customers' accounts, in their own business portfolios, are listed normally. Also check the profile doesn't show **Login needed** in Business settings → Instagram profiles: Meta won't share it with apps until someone logs into Instagram there.

**Social accounts → Instagram → Connect**, sign in with Instagram (or Facebook), choose the business portfolio and the Instagram account(s) to share, and allow access. Each shared account is added. The first import starts straight away. Within a minute or two the account shows your name and picture, and its posts and daily numbers appear in Analytics and the account audit. The account's **What works** list shows what's imported.

## 4. Publishing

Scheduled Instagram posts publish on their own, with the same scheduler, approvals, retries and publishing log as LinkedIn.

| Post | How it's published |
|---|---|
| One photo | Photo post (with the post's alt text) |
| One video, or format **Reel** | Reel, also shown in the feed |
| 2–20 photos and videos | Carousel (alt text goes on the first photo) |
| Story | Reminder workflow: Instagram's stickers and links can't be added through the API |

**What it needs**

1. **File storage (Vercel Blob, LAUNCH_PLAN step 2).** Instagram doesn't accept uploads: it downloads each photo and video from a link. RF Media gives it a link signed for that one file, straight to private storage and valid for 2 hours, so the files stay private. Without storage there's no media, and every Instagram post needs some.
2. **Publishing switched on:** add `instagram` to `FEATURE_PUBLISHING_PLATFORMS` (e.g. `linkedin,instagram`) once the live check below passes. Until then, Instagram posts get the reminder workflow.
3. **The posting permission:** accounts that connected without `instagram_content_publish` get reminders, and the account page says so.

**Instagram's rules, checked before a post is scheduled**

- Photos must be between **4:5** (portrait) and **1.91:1** (landscape). A 9:16 phone photo is refused for direct publishing, with a message saying to crop it. For posts that go through a reminder it's only a warning, because the Instagram app crops.
- Photos are sent as **JPEG**. PNG, WebP and GIF files (a GIF's first frame) and JPEGs over 8 MB are converted automatically and stored next to the original (`<file>.ig.jpg`, deleted with it).
- Reels: **MP4 or MOV**, 3 seconds to 15 minutes, up to 300 MB, H.264 or HEVC video with AAC audio (Instagram reports a wrong codec after processing, and the post fails with that reason).
- Captions: 2,200 characters, **30 hashtags** (including any typed into the caption) and 20 @mentions.
- About **50 posts a day** per account through apps. When that's reached, RF Media tries again an hour later with the same upload.

**How a post is published.** Instagram downloads each file into an upload ("container"), processes videos, and then publishes the upload. RF Media saves each step on the post. While a video is processing, the job checks back every minute without using up a retry, for up to 30 minutes. An upload can only be published once, and a retry checks its status before doing anything. So a reply lost in a timeout never leads to a second post: RF Media finds the post on the profile and links it.

**Large files.** Vercel refuses requests over 4.5 MB, so files over 4 MB (most reel videos) are uploaded straight from the browser to storage, with a progress percentage. Vercel Blob needs no setup for this. An S3/R2 bucket needs the CORS policy in [deployment.md](deployment.md#file-storage-with-an-s3-compatible-bucket); without it, large uploads are blocked and the app says so.

**Live check, once the Meta app and file storage exist.** Publish a photo, a carousel and a short reel to your own account, and confirm that each appears with its link in RF Media. Meta's docs disagree with each other on a few points the tests can't settle, so check these too:
- Sign-in shows the Instagram option, and the token's permissions (from `debug_token`) include `instagram_manage_insights` and `instagram_content_publish`.
- Publishing works with the Unified login token (Meta's publishing reference still lists a user token).
- Carousels of 11–20 items. Some of Meta's pages still say 10.
- The daily limit. Meta's pages say 50 in one place and 100 in another.

## 5. Before customers can connect

While the app is in Development mode, only people with a role on the app (and Instagram Testers, step 7 of section 1) can connect. For customers' accounts:

1. Connect a **verified business portfolio** (Business Verification needs business documents and takes days, so start early).
2. In **App settings → Basic**, set the **Privacy Policy URL** to `${APP_URL}/privacy` and choose **Data deletion instructions URL** with `${APP_URL}/data-disclosures#data-deletion` (the page explains how people delete their data). The deauthorize callback is optional: when someone removes RF Media, the next call fails and the account is marked for reconnecting. Disconnecting in RF Media deletes the stored token but doesn't withdraw access at Meta: `DELETE /me/permissions` would end it for every account connected through the same business, in every workspace, and RF Media doesn't record whose grant a token is. The disconnect message points to Settings → Integrations → Connected apps in the business portfolio instead.
3. Become a **Tech Provider** (the dashboard offers it) and submit **App Review** for Advanced Access to `instagram_basic`, `instagram_manage_insights` and `instagram_content_publish`. Each needs a use case and a screen recording; for publishing, record scheduling a post in RF Media and it appearing on Instagram.
4. Switch the app to **Live**.

## API versions

Meta supports each Graph API version for about two years. Before the configured version is retired, update `INSTAGRAM_API_VERSION`, run `npm test`, and re-check an Instagram sync in staging.

## Reference

- Instagram API with Unified login: <https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-unified-login> (get started, authentication, permissions)
- Facebook Login for Business (configurations): <https://developers.facebook.com/documentation/facebook-login/facebook-login-for-business>
- Media insights: <https://developers.facebook.com/docs/instagram-platform/reference/instagram-media/insights>
- Account insights: <https://developers.facebook.com/docs/instagram-platform/api-reference/instagram-user/insights>
- Content publishing: <https://developers.facebook.com/docs/instagram-platform/content-publishing> (error subcodes: <https://developers.facebook.com/docs/instagram-platform/instagram-graph-api/reference/error-codes>)
- Create a Meta app for Instagram: <https://developers.facebook.com/docs/instagram-platform/create-an-instagram-app>
