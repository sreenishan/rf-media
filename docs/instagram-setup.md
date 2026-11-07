# Instagram integration — setup guide

RF Media connects Instagram through Meta's **Instagram API with Instagram Login** (Business Login for Instagram, `graph.instagram.com`, version `v27.0`). It works with any Instagram **professional account** (Business or Creator). A Facebook Page isn't needed.

| What | Status | Permission |
|---|---|---|
| Connect (log in with Instagram) | ✅ | `instagram_business_basic` |
| Posts and reels from the last 180 days (up to 100), with likes and comments | ✅ | `instagram_business_basic` |
| Each post's reach, views, saves and shares | ✅ | `instagram_business_manage_insights` |
| Daily reach and views for the last 90 days | ✅ | `instagram_business_manage_insights` |
| Follower count | ✅ from the day you connect | `instagram_business_basic` |
| Stories | Not imported | Instagram keeps story stats for only 24 hours |
| Publishing photos, carousels (2–20 photos and videos) and reels | ✅ built, to verify live (section 4) | `instagram_business_content_publish` |
| Publishing stories | Reminder workflow | — |

Good to know:

- Instagram retired **impressions** in 2025. Its replacement, **views** (times a post was shown or played), fills RF Media's impressions figures.
- Daily numbers follow Instagram's days, which run midnight to midnight **Pacific time**, and can lag by up to 48 hours. The last three days are re-checked on every sync.
- Instagram only reports the current follower count, so the follower chart fills in from the day you connect.

## 1. Create the Meta app (about 20 minutes)

1. Check the Instagram account is a **public professional account**: in the Instagram app, **Settings → Account type and tools → Switch to professional account** (Business or Creator).
2. Go to <https://developers.facebook.com>, log in with Facebook, and register as a developer if asked.
3. **My Apps → Create app.** Use case **Other** → app type **Business** → app name `RF Media` and a contact email. Connecting a business portfolio can wait (it's needed before going Live).
4. In the new app, add the **Instagram** product and open **API setup with Instagram login**.
5. **Generate access tokens → Add account**, and log in with your Instagram account. This gives it a role on the app, which is what lets it connect while the app is in Development mode.
6. **Set up Instagram business login → Business login settings → OAuth redirect URIs**, add each environment's address and save:
   - `https://rf-media-staging.vercel.app/api/oauth/instagram/callback`
   - `https://<your-domain>/api/oauth/instagram/callback` (once production exists)

   The address must match exactly, so check the saved value. If the dashboard added a slash at the end, RF Media has to send the same address (a one-line change in `redirectUri`, lib/integrations/oauth.ts).
7. Copy the **Instagram app ID** and **Instagram app secret** shown on **API setup with Instagram login**. They're different from the Meta app ID at the top of the dashboard.

## 2. Configure RF Media

In Vercel (never paste secrets into chat or commit them):

```bash
INSTAGRAM_APP_ID=...
INSTAGRAM_APP_SECRET=...
# Optional; this is the default.
INSTAGRAM_API_VERSION=v27.0
```

Redeploy so the new settings take effect.

## 3. Connect and check

**Social accounts → Instagram → Connect**, log in to Instagram and allow access. The first import starts straight away. Within a minute or two the account shows your name and picture, and its posts and daily numbers appear in Analytics and the account audit. The account's **What works** list shows what's imported.

## 4. Publishing

Scheduled Instagram posts publish on their own, with the same scheduler, approvals, retries and publishing log as LinkedIn.

| Post | How it's published |
|---|---|
| One photo | Photo post (with the post's alt text) |
| One video, or format **Reel** | Reel, also shown in the feed |
| 2–20 photos and videos | Carousel (alt text goes on the first photo) |
| Story | Reminder workflow: Instagram's stickers and links can't be added through the API |

**What it needs**

1. **File storage (Cloudflare R2, LAUNCH_PLAN step 2).** Instagram doesn't accept uploads: it downloads each photo and video from a link. RF Media gives it a presigned link straight to the private bucket, valid for 2 hours, so the bucket stays private. Without storage there's no media, and every Instagram post needs some.
2. **Publishing switched on:** add `instagram` to `FEATURE_PUBLISHING_PLATFORMS` (e.g. `linkedin,instagram`) once the live check below passes. Until then, Instagram posts get the reminder workflow.
3. **The posting permission:** accounts that connected without `instagram_business_content_publish` get reminders, and the account page says so.

**Instagram's rules, checked before a post is scheduled**

- Photos must be between **4:5** (portrait) and **1.91:1** (landscape). A 9:16 phone photo is refused for direct publishing, with a message saying to crop it. For posts that go through a reminder it's only a warning, because the Instagram app crops.
- Photos are sent as **JPEG**. PNG, WebP and GIF files (a GIF's first frame) and JPEGs over 8 MB are converted automatically and stored next to the original (`<file>.ig.jpg`, deleted with it).
- Reels: **MP4 or MOV**, 3 seconds to 15 minutes, up to 300 MB, H.264 or HEVC video with AAC audio (Instagram reports a wrong codec after processing, and the post fails with that reason).
- Captions: 2,200 characters, **30 hashtags** (including any typed into the caption) and 20 @mentions.
- About **50 posts a day** per account through apps. When that's reached, RF Media tries again an hour later with the same upload.

**How a post is published.** Instagram downloads each file into an upload ("container"), processes videos, and then publishes the upload. RF Media saves each step on the post. While a video is processing, the job checks back every minute without using up a retry, for up to 30 minutes. An upload can only be published once, and a retry checks its status before doing anything. So a reply lost in a timeout never leads to a second post: RF Media finds the post on the profile and links it.

**Large files.** Vercel refuses requests over 4.5 MB, so files over 4 MB (most reel videos) are uploaded straight from the browser to R2, with a progress percentage. This needs the bucket's CORS policy from LAUNCH_PLAN step 2; without it, large uploads are blocked and the app says so.

**Live check, once the Meta app and R2 exist.** Publish a photo, a carousel and a short reel to your own account, and confirm that each appears with its link in RF Media. Meta's docs disagree with each other on a few points the tests can't settle, so check these too:
- The upload path uses the account's Instagram user ID (`user_id`), the same one the import uses.
- Carousels of 11–20 items. Some of Meta's pages still say 10.
- The daily limit. Meta's pages say 50 in one place and 100 in another.

## 5. Before customers can connect

While the app is in Development mode, only accounts added in step 5 of section 1 can connect. For customers' accounts:

1. Connect a **verified business portfolio** (Business Verification needs business documents and takes days, so start early).
2. Add the **Deauthorize callback** and **Data deletion request** URLs in Business login settings. These endpoints aren't built yet; they come before App Review.
3. Submit **App Review** for `instagram_business_basic`, `instagram_business_manage_insights` and `instagram_business_content_publish`. Each needs a use case and a screen recording; for publishing, record scheduling a post in RF Media and it appearing on Instagram.
4. Switch the app to **Live**.

## Access tokens

Logging in gives a 1-hour token, which RF Media immediately exchanges for a 60-day one. The daily sync renews it once it has under 50 days left, so it never lapses while the account syncs. If renewal keeps failing, owners and admins get a reminder a week before expiry, and the account shows **Reconnect**.

## API versions

Meta supports each Graph API version for about two years. Before the configured version is retired, update `INSTAGRAM_API_VERSION`, run `npm test`, and re-check an Instagram sync in staging.

## Reference

- Business Login for Instagram: <https://developers.facebook.com/docs/instagram-platform/instagram-api-with-instagram-login/business-login>
- Media insights: <https://developers.facebook.com/docs/instagram-platform/reference/instagram-media/insights>
- Account insights: <https://developers.facebook.com/docs/instagram-platform/api-reference/instagram-user/insights>
- Content publishing: <https://developers.facebook.com/docs/instagram-platform/content-publishing> (error subcodes: <https://developers.facebook.com/docs/instagram-platform/instagram-graph-api/reference/error-codes>)
- Create a Meta app for Instagram: <https://developers.facebook.com/docs/instagram-platform/create-an-instagram-app>
