# Meta App Review: letting everyone connect Instagram

While the Meta app **RF Media Social** (App ID 1339024052638493) is in Development mode, only people with a role on the app can connect. To let any business connect its Instagram professional account, Meta must approve **Advanced Access** for the permissions below, after **Business Verification** of Rapdfly Private Limited. Then the app is switched to **Live**.

## 1. Before you submit

- [ ] **Business Verification** done for Rapdfly Private Limited (business.facebook.com → Settings → Security Centre → Start verification). Needs the company's legal name, address, phone, website, and a document such as the certificate of incorporation or GST certificate. Takes about 2–5 days.
- [ ] **Support email** in RF Media is real (`lib/brand.ts`), and the privacy policy and data disclosures pages mention it.
- [ ] **App settings → Basic** in the Meta app:
  - App icon (1024 × 1024), category **Business and pages**
  - Privacy Policy URL: `https://<site>/privacy`
  - Terms of Service URL: `https://<site>/terms`
  - Data deletion instructions URL: `https://<site>/data-disclosures#data-deletion`
  - App domains: the site's domain
- [ ] A site reviewers can reach. Staging works (`https://rf-media-staging.vercel.app`); a production domain looks better.
- [ ] **A reviewer login**: an RF Media account (with a verified email) that reviewers can sign in with, and an Instagram professional account they can connect. Add the reviewer instructions in the submission's "App verification details".
- [ ] **Tester check**: add someone from a *different* business as an Instagram Tester (App roles → Roles), have them accept, and confirm their account connects. This proves customers' accounts are found without `INSTAGRAM_FALLBACK_ACCOUNT_IDS`.

### Reviewer instructions (paste into "App verification details")

The reviewer login (email and password) is in `meta-reviewer-login.txt` in the project folder. It isn't in git; copy it from there.

> Sign in at https://rf-media-staging.vercel.app/sign-in with the email and password below. You'll be in the "Insta" workspace as an Admin, with the business's Instagram account (rapdfly_private_limited) already connected.
> - **Connected accounts** (left menu, Workspace → Connected accounts): the connected Instagram account, its permissions, and **Sync now** (imports insights). **Instagram → Connect** shows the Facebook Login for Business flow.
> - **Results** (left menu, Track → Results): the imported insights for the account and each post.
> - **Create post**: write a caption, add a photo, choose the Instagram account, then **Publish now** or **Schedule**. The post appears on Instagram, and **Post status** shows it as Published with its link.
>
> Email: meta-reviewer@rapdfly.com
> Password: (from meta-reviewer-login.txt)

Remove the reviewer from the workspace (Team page) once the review is finished.

## 2. Permissions to request (Advanced Access)

Request each on **App Review → Permissions and features**. Each needs a use-case description and a screen recording.

### instagram_basic

> RF Media is a social media management tool for small businesses. After a business connects its Instagram professional account through Facebook Login for Business, RF Media reads the account's profile (username, name, profile picture, follower count) and its recent media (captions, type, permalink, timestamp, like and comment counts) to show the account on the Connected accounts page and list its posts on the Results page. Data is only shown to members of the business's own workspace.

**Recording:** sign in → Social accounts → Instagram → Connect → Facebook's screens (choose the business and the Instagram account) → back in RF Media, the account card with name and picture → Results page listing the account's posts.

### instagram_manage_insights

> RF Media imports insights for the business's own Instagram account and its posts (reach, views, likes, comments, saves, shares, daily reach and follower count) so the business can see how its posts perform, compare formats and pick the best times to post. Insights are imported once a day and shown only to the business's own workspace.

**Recording:** Social accounts → Sync now → "Last sync … ago" → Results page with reach, engagement rate, the trends chart and the per-post table.

### instagram_content_publish

> Businesses write or generate a post in RF Media, attach their photos or videos, and schedule it. At the scheduled time RF Media publishes the photo, carousel or reel to the business's own Instagram account through the Content Publishing API, and marks it published only after Instagram confirms. Nothing is published without the user scheduling it or clicking Publish now.

**Recording:** Create post → choose the Instagram account → write the caption → add a photo → Publish now (or schedule 2 minutes ahead) → Post status shows Published with the link → open the link: the post on Instagram.

### business_management

> When a business connects through Facebook Login for Business, RF Media receives a token for the business integration. RF Media uses business_management only to look up which Instagram professional accounts belong to the business that granted access (its owned Instagram accounts), so the right accounts are added to the user's workspace. RF Media does not create, change or remove business assets, users or settings.

**Recording:** the same Connect flow, highlighting the business and Instagram account chosen on Facebook's screen and the same account appearing in RF Media.

### Also check

- **instagram_manage_comments** and **instagram_manage_messages** are not requested; RF Media doesn't use them.
## 2b. Facebook Pages permissions (Advanced Access)

Not `publish_video`: Meta's Video API guide lists only the three below for posting videos to a Page; `publish_video` is for live video.

Same submission, same reviewer login. The Facebook Page (Rapdfly Private Limited) is already connected in the "Insta" workspace.

### pages_show_list

> When a business connects Facebook through Facebook Login for Business, RF Media lists the Facebook Pages the person manages so they can choose which Pages to add to their workspace. Only the Pages they select are saved, and only their name, ID and profile picture are shown, to members of that business's own workspace.

### pages_read_engagement

> RF Media reads the connected Page's basic details (name and profile picture) and the Page's own recent posts. It uses them to show the Page on the Connected accounts page and to confirm that a post RF Media published really went out, so the business sees it as Published with a link on the Post status page. This data is shown only to members of the business's own workspace.

### pages_manage_posts

> Businesses write or generate a post in RF Media, add photos or a video if they want, and schedule it or click Publish now. At that time RF Media publishes the text, photo or video post to the business's own Facebook Page, and marks it published only after Facebook confirms, with a link to the post. Nothing is posted without the user scheduling it or clicking Publish now. RF Media never comments, edits or deletes Page content.


## 3. The recordings

Meta lets you upload the same screencast for several permissions. Three short videos cover everything (recorded on 16 Nov 2026: `rf-media-review-v2-A-instagram.mp4`, `-B-facebook-page.mp4`, `-C-facebook-video.mp4`):

**Video A — Instagram** (upload for instagram_basic, instagram_manage_insights, instagram_content_publish, business_management)

1. Show the browser at https://rf-media-staging.vercel.app/sign-in and sign in with the reviewer login.
2. Left menu → **Connected accounts**. Point at the Instagram card (name, picture, permissions).
3. On **Instagram**, click **Connect** → **Continue to Instagram**. Go through Facebook's screens: the business, the Instagram account, the permission list. Back in RF Media, the account card shows again.
4. Click **Sync now** on the Instagram account, wait for "Last sync … ago".
5. Left menu → **Results**: reach, engagement and the per-post table (insights).
6. Left menu → **Create**: account **Instagram**, write a caption, **Add your own** → upload a photo (square or 4:5), then **Publish now** → confirm.
7. Wait for **Published**, click the link to the post: it opens on Instagram.

**Video B — Facebook Page** (upload for pages_show_list and pages_read_engagement)

1. Signed in, **Connected accounts** → **Facebook Page** → **Connect** → **Continue to Facebook Page**. Go through Facebook's screens: choose the Page and allow the permissions. Back in RF Media, the Page card shows.
2. **Create**: account **Facebook Page**, write a caption, **Publish now** → confirm → **Published** → open the link: the post on the Page.

**Video C — a video on the Page** (upload for pages_manage_posts)

1. **Create → Make a video**: write a few words, **Save and add a caption**, choose the account **Facebook Page** and set Format to **Video** (Facebook publishes videos directly; Reels get a reminder), add a caption, **Publish now** → confirm → **Published** → open the link: the video on the Page.

## 4. Recording tips

- Record the whole flow in one take, in English, at a readable size (1280 × 720 or larger). No sound needed; add captions or on-screen notes if a step isn't obvious.
- Show the Facebook/Instagram consent screens: reviewers check that each permission is used where you say.
- Use the reviewer account you provide, so they can repeat it.
- On Windows 11: **Snipping Tool → Record** (or Win + Shift + R), select the browser window, Start. Stop saves an MP4. Trim the start and end in Clipchamp if needed.
- Posts made while the app is still in Development mode are visible only to people with a role on the app. That's expected; reviewers know it.

## 5. Submitted

Submission prepared on 18 Nov 2026 (RF Media Social is a Tech Provider; unused Instagram permissions ads_management, ads_read, instagram_manage_comments and instagram_manage_messages were removed from the use case). Data handling: processors Vercel Inc. (USA, Singapore), Neon Inc. (Singapore), Groq Inc. (USA); responsible entity Rapdfly Private Limited, India; no national security disclosures; no formal authority-request policy yet. Website platform: https://rf-media-staging.vercel.app/.

## 6. After approval

1. App Review shows each permission as **Advanced Access** approved.
2. Switch the app to **Live** (top of the app dashboard).
3. `INSTAGRAM_FALLBACK_ACCOUNT_IDS` can be removed from Vercel once a customer's account connects normally.
4. Connect a test account from another business to confirm.
