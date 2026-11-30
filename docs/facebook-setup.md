# Facebook Pages integration — setup guide

RF Media publishes to **Facebook Pages** through Meta's Pages API on `graph.facebook.com`. It uses the same Graph API version as Instagram (`INSTAGRAM_API_VERSION`, default `v27.0`) and the **same Meta app** (`META_APP_ID` / `META_APP_SECRET`). Personal Facebook profiles can't be posted to by apps; only Pages you manage.

| What | Status | Permission |
|---|---|---|
| Connect (sign in with Facebook, choose Pages) | ✅ | `pages_show_list` |
| Publishing text posts | ✅ built, to verify live (section 4) | `pages_manage_posts`, `pages_read_engagement` |
| Publishing one photo, or several photos in one post | ✅ built, to verify live | `pages_manage_posts`, `pages_read_engagement` |
| Publishing a video | ✅ built, to verify live | `pages_manage_posts`, `pages_read_engagement` (no `publish_video`: that's for live video) |
| Reels | Reminder workflow | — |
| Page and post insights import | Not built yet | `read_insights` (later) |

How the connection works:

- Signing in gives RF Media the person's token, which is swapped for a **long-lived one (about 60 days)** straight away. Nothing renews that token without the person signing in again. But a **Page's own token** asked for with a long-lived one **never expires**, so the account's first sync, queued when it's connected, swaps the person's token for the Page's. That's what's stored, encrypted, so a connected Page doesn't need reconnecting every 60 days. Pages connected before this change are swapped by their next daily sync.
- Publishing uses the Page's token. Until the sync has swapped it, a publish asks Facebook for the Page's token with the person's token. Then the person must still manage the Page (with the *Create content* task). If they don't, the post fails with that reason, without retrying.
- A Page's token stops working if the person changes their Facebook password, loses their role on the Page, or removes RF Media in Facebook's settings. The next publish or sync then marks the Page **expired** and tells owners and admins to reconnect. If a swap can't be finished (Facebook unavailable, or the person no longer manages the Page), the person's token stays and the next sync tries again. Owners get a "reconnect soon" notice a week before that token would lapse.
- Disconnecting a Page deletes the stored token but doesn't withdraw RF Media's access on Facebook: `DELETE /me/permissions` would end it for every Page connected with the same Facebook login, in every workspace. The disconnect message points to Facebook's Settings → Business integrations instead.

## 1. Set up the Meta app (about 20 minutes)

Use the Meta app you created for Instagram ([instagram-setup.md](instagram-setup.md)).

1. **Add the Pages use case:** in the app, **Use cases → Add use case → Manage everything on your Page** (the name can vary slightly). Under **Customise → Permissions**, add `pages_show_list`, `pages_read_engagement` and `pages_manage_posts`. Videos need nothing more: Meta's Video API guide lists these three for Page videos, and `publish_video` is only for live video.
2. **Login.** The app uses **Facebook Login for Business**, so create a second **configuration** next to the Instagram one: **Facebook Login for Business → Configurations → Create**:
   - Access token type: **User access token** (not system user; RF Media needs to list the Pages the person manages).
   - Assets: **Pages**.
   - Permissions: the four above.
   Note its **configuration ID**.
3. **Redirect URL:** under Facebook Login for Business → **Settings → Valid OAuth Redirect URIs**, add:
   - `https://rf-media-staging.vercel.app/api/oauth/facebook/callback`
   - `https://<your-domain>/api/oauth/facebook/callback` (once production exists)
4. While the app is in **Development mode**, only people with a role on the app (**App roles**) can connect, and only Pages they manage.

## 2. Configure RF Media

In Vercel (never paste secrets into chat or commit them):

```bash
# Already set for Instagram:
META_APP_ID=...
META_APP_SECRET=...
# New: the Pages configuration's ID (numbers only).
FACEBOOK_CONFIG_ID=...
```

Until `FACEBOOK_CONFIG_ID` is set, the **Facebook Page** card on Social accounts says **Not configured** and has no Connect button, even though the Meta app ID and secret are already there for Instagram. A Facebook Login for Business app can't complete a sign-in that only lists permissions, so RF Media doesn't offer one.

If your Meta app uses the classic **Facebook Login** product instead of Facebook Login for Business, set `FACEBOOK_LOGIN=classic` (and skip the configuration): RF Media then asks for the four permissions itself, and `FACEBOOK_CONFIG_ID` isn't used.

Redeploy so the new settings take effect.

## 3. Connect and check

**Social accounts → Facebook Page → Connect**, sign in with Facebook, choose the Page(s) to share, and allow access. Each Page you chose and can post to is added with its name and picture. Its **What works** list shows whether posts will publish directly and why.

**Pages you can't post to aren't connected.** Facebook lists what you may do on each Page as tasks; posting needs **Create content** (`CREATE_CONTENT`). A Page you shared without that task is left out, and Social accounts says how many were left out and why (a count; Page names are never put in the address). Ask someone with full control of the Page to give you that access in the Page's settings on Facebook, then connect again. Such a Page doesn't use up one of the plan's account places. If Facebook's reply doesn't list tasks for a Page at all, the Page is connected as before.

If the Page is **already connected** and you reconnect with a login that can't post to it, the connection is left exactly as it was: the stored access may be a colleague's that still works, and yours would replace it with one that can't post. The Page then shows a note saying a reconnect was turned away (until its next sync), and the refusal is in the audit log (`social_account.reconnect_refused`). If the stored access no longer works either, the next publish or sync says so and marks the Page as usual (see above).

## 4. Publishing

Scheduled Page posts publish on their own, with the same scheduler, approvals, retries, pause/stop and publishing log as LinkedIn and Instagram.

| Post | How it's published |
|---|---|
| No photo or video | Text post (`/{page}/feed`) |
| One photo | Photo post with the caption and alt text (`/{page}/photos`) |
| Several photos | One post with all of them, in the order chosen: the photos are uploaded unpublished, 4 at a time, then attached to the post |
| One video, or format **Video** | Video post with the caption as its description (`/{page}/videos`). Facebook processes it, and it appears on the Page when that's done |
| A video with other files, or several videos | Refused before scheduling: Facebook can't post them together |
| Reel | Reminder workflow |

**What it needs**

1. **File storage (Vercel Blob, LAUNCH_PLAN step 2)** for photos and videos. Facebook downloads each file from a link signed for that file, valid for 2 hours, so the files stay private. Text posts work without storage.
2. **Publishing switched on:** add `facebook` to `FEATURE_PUBLISHING_PLATFORMS` (e.g. `linkedin,instagram,facebook`) once the live check below passes. Until then, Page posts get the reminder workflow.
3. **The posting permission:** Pages connected without `pages_manage_posts` get reminders for every post, videos included. The account page says which.

**Facebook's rules, handled automatically**

- Photos: JPEG, PNG, GIF, BMP or TIFF, up to 10 MB. WebP photos and anything larger are converted to JPEG and stored next to the original (`<file>.fb.jpg`). Later attempts use that copy again instead of converting the photo each time.
- Captions up to 63,206 characters.

**Lost replies.** Before posting, RF Media notes on the post when its first attempt began, and keeps the note until the post's ID is safely stored. If Facebook posts but the reply is lost (a timeout or a dropped connection), or the scheduler's run stops before the result is saved, the retry first looks for the post among the Page's latest posts (and videos) by its text, as far back as that first attempt. If it's there, RF Media links to it instead of posting again. If it isn't, the retry posts it, except for a video (below). Text and photo posts are on the Page as soon as Facebook has made them, so the retry sees one that went live. Errors Facebook returns (a refused post) clear the note, so the next attempt posts normally.

**Videos Facebook doesn't answer.** A video only appears on the Page once Facebook has processed it, which can take many minutes for a large file, and a retry can't see it before then. That's why RF Media also notes when it sends a video:

- If Facebook answers with an error, the note is cleared and the video is retried as usual.
- If no answer comes (the upload took more than 40 seconds, or the connection dropped), Facebook may still post the video. That attempt is logged as failed and retried at least 5 minutes later. The retry, and one every 5 minutes after it, only looks for the video on the Page and never uploads it again. These checks don't use up retries. As soon as the video appears, the post shows **Published** with its link.
- If the video still isn't on the Page 30 minutes after it was sent, the post fails with that reason and RF Media stops checking. Facebook may still post it later, so check the Page before you retry: a retry looks for the video once more, and uploads it again only if it isn't there. A video Facebook takes more than 30 minutes to process can therefore end up on the Page twice, but only if someone retries before it appears.

The same checks run when Facebook confirmed a video but the result couldn't be saved (the scheduler's run stopped, or the database write failed).

**Time limits.** The scheduler's run is stopped after 60 seconds, so each publish gets 45 seconds in all. Within that, each photo upload gets up to 20 seconds (4 photos upload at a time), the post itself 20 seconds, and a video upload 40 seconds. A step that's too slow ends the attempt as an ordinary failure: it's retried as usual (after 1 minute, then longer), with the note kept. A video upload with no answer within its 40 seconds is handled as described above, since Facebook may still be downloading it. A smaller or shorter video, which Facebook can download within 40 seconds, avoids that wait.

**Live check (once storage exists):** on staging, schedule a text post, a photo, three photos and a short MP4 to a test Page a few minutes ahead. Each should show **Published** with a working link, and the publishing log should list one attempt each. Then set `FEATURE_PUBLISHING_PLATFORMS=linkedin,instagram,facebook`.

## 5. App Review (before customers can connect)

Submit `pages_show_list`, `pages_read_engagement` and `pages_manage_posts` for **Advanced access**, with Business verification done (LAUNCH_PLAN step 4). Each permission needs a short use case and a screencast. For example: connect a Page, schedule a post, then show it published on the Page.

## Code

- `lib/integrations/facebook.ts`: sign-in, Pages, the Page token, publishing and lost-reply recovery
- `lib/integrations/facebook-parse.ts`: post types, media rules and response parsing (no network)
- `lib/integrations/tokens.ts` (`renewAccess`, called by the sync job in `lib/jobs/runner.ts`): swapping the person's token for the Page's
- `app/api/oauth/[platform]/callback/route.ts`: which of the Pages shared at sign-in are connected
- `tests/facebook-publish.test.ts`, `tests/facebook-connect.test.ts` and `tests/meta-token-renewal.test.ts`, run against a stand-in for Facebook (`tests/helpers/fake-facebook.ts`)
