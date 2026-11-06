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
| Direct publishing | Not built yet: reminders until then | `instagram_business_content_publish` (requested now so nobody has to reconnect later) |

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

## 4. Before customers can connect

While the app is in Development mode, only accounts added in step 5 can connect. For customers' accounts:

1. Connect a **verified business portfolio** (Business Verification needs business documents and takes days, so start early).
2. Add the **Deauthorize callback** and **Data deletion request** URLs in Business login settings. These endpoints aren't built yet; they come before App Review.
3. Submit **App Review** for `instagram_business_basic` and `instagram_business_manage_insights` (and `instagram_business_content_publish` once publishing is built). Each needs a use case and a screen recording.
4. Switch the app to **Live**.

## Access tokens

Logging in gives a 1-hour token, which RF Media immediately exchanges for a 60-day one. The daily sync renews it once it has under 50 days left, so it never lapses while the account syncs. If renewal keeps failing, owners and admins get a reminder a week before expiry, and the account shows **Reconnect**.

## API versions

Meta supports each Graph API version for about two years. Before the configured version is retired, update `INSTAGRAM_API_VERSION`, run `npm test`, and re-check an Instagram sync in staging.

## Reference

- Business Login for Instagram: <https://developers.facebook.com/docs/instagram-platform/instagram-api-with-instagram-login/business-login>
- Media insights: <https://developers.facebook.com/docs/instagram-platform/reference/instagram-media/insights>
- Account insights: <https://developers.facebook.com/docs/instagram-platform/api-reference/instagram-user/insights>
- Create a Meta app for Instagram: <https://developers.facebook.com/docs/instagram-platform/create-an-instagram-app>
