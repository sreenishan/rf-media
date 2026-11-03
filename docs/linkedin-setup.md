# LinkedIn integration — setup guide

RF Media uses LinkedIn's official, versioned REST API (`Linkedin-Version: 202610`). What works depends on which LinkedIn developer **products** your app has been approved for.

| Capability | Personal profile | Company Page | LinkedIn product needed |
|---|---|---|---|
| Connect (sign in) | ✅ | — | Sign In with LinkedIn using OpenID Connect (self-serve) |
| Publish text, single-image and multi-image posts | ✅ | — | Share on LinkedIn (self-serve) |
| Daily impressions, reactions, comments, reshares | ✅ | — | Community Management API (`r_member_postAnalytics`) |
| Per-post results | Only for posts published through RF Media¹ | ✅ all posts (last 180 days) | Community Management API |
| Find & connect Company Pages you administer | — | ✅ | Community Management API (`rw_organization_admin`) |
| Publish to Company Pages | — | ✅ | Community Management API (`w_organization_social`) |
| Daily page impressions, clicks, engagements, follower history | — | ✅ | Community Management API |
| Video and article posts | Reminder workflow | Reminder workflow | Not yet implemented |

¹ Listing *all* of a member's posts requires `r_member_social`, which LinkedIn restricts to approved partners. RF Media therefore reports per-post results only for posts it published (it knows their IDs), plus daily totals for everything.

## 1. Create the LinkedIn app (about 10 minutes)

1. Go to <https://www.linkedin.com/developers/apps> and click **Create app**.
2. Name it, and link it to a **LinkedIn Company Page** (LinkedIn requires one; a page admin must verify the association).
3. Add your logo and privacy policy URL (`https://<your-domain>/privacy`).
4. Under **Products**, request:
   - **Sign In with LinkedIn using OpenID Connect** — instant.
   - **Share on LinkedIn** — instant.
   - **Community Management API** — needs a short application and review. Apply now; it can take a while. (Note LinkedIn's rule that the Community Management API product may need to be on its own app — follow the form's guidance.)
5. Under **Auth → OAuth 2.0 settings**, add each environment's redirect URL:
   - `http://localhost:3000/api/oauth/linkedin/callback`
   - `https://staging.<your-domain>/api/oauth/linkedin/callback`
   - `https://<your-domain>/api/oauth/linkedin/callback`
6. Copy the **Client ID** and **Client Secret**.

## 2. Configure RF Media

In `.env` (never commit it; never paste secrets into chat):

```bash
LINKEDIN_CLIENT_ID=...
LINKEDIN_CLIENT_SECRET=...
# Products approved so far. Add member_analytics and/or community once LinkedIn approves them.
LINKEDIN_PRODUCTS=share
LINKEDIN_API_VERSION=202610
```

Only scopes for the listed products are requested. If you list a product LinkedIn hasn't approved, LinkedIn sign-in fails with `unauthorized_scope_error`.

## 3. Verify publishing, then enable it

Direct publishing stays off until you've checked it in your environment:

1. Restart the app, go to **Social accounts → LinkedIn → Connect**, and approve.
2. In the AI studio, create a short test post for the LinkedIn account and use **Publish now**. With publishing not yet enabled you'll get the reminder workflow — that's expected.
3. Set `FEATURE_PUBLISHING_PLATFORMS=linkedin`, restart, and **Publish now** a test post. Confirm it appears on your LinkedIn profile and that RF Media shows it as published with a working "View on platform" link. Delete the test post on LinkedIn if you like.

## 4. Analytics sync

- Syncs run when an account is connected, when you click **Sync now**, and once a day via the job runner (`npm run worker` locally, or a cron calling `POST /api/jobs/run` in production).
- Each sync imports the last 90 days of daily metrics. Company Pages also get posts from the last 180 days. LinkedIn's organisation statistics cover a rolling 12-month window.
- LinkedIn numbers are "best-effort accurate" per LinkedIn's docs. LinkedIn notes that member reaction/comment/reshare totals may not match the LinkedIn UI exactly.

## Access tokens

LinkedIn access tokens last 60 days. Refresh tokens are only issued to some approved apps:

- With a refresh token, RF Media refreshes automatically.
- Without one, owners and admins get a notification a week before expiry, and the account shows **Reconnect**. Reconnecting takes a few seconds and keeps scheduled posts publishing.

## API versions

LinkedIn supports each monthly version for about a year (for example, 202511 sunsets on 16 November 2026). Before the configured version sunsets, update `LINKEDIN_API_VERSION`, run `npm test`, and re-check publishing in staging.

## Reference

- Posts API: <https://learn.microsoft.com/linkedin/marketing/community-management/shares/posts-api>
- Member post statistics: <https://learn.microsoft.com/linkedin/marketing/community-management/members/post-statistics>
- Organization share statistics: <https://learn.microsoft.com/linkedin/marketing/community-management/organizations/share-statistics>
- Organization access control: <https://learn.microsoft.com/linkedin/marketing/community-management/organizations/organization-access-control-by-role>
