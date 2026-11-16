# X (Twitter) integration: setup guide

RF Media connects X accounts with **OAuth 2.0 (Authorization Code with PKCE)** and publishes through the official **X API v2**.

| Capability | Status |
|---|---|
| Connect (sign in with X) | ✅ OAuth 2.0 with PKCE, confidential client |
| Stay connected | ✅ Access tokens last 2 hours; RF Media renews them with the refresh token (`offline.access`) |
| Publish text posts | ✅ `POST /2/tweets` |
| Publish posts with 1–4 photos | ✅ Photos uploaded with `POST /2/media/upload` first. JPEG, PNG, GIF and WebP up to 5 MB are sent as they are; other photos are converted to JPEG. The first photo gets the post's alt text |
| Threads and videos | Reminder workflow (not built yet) |
| Analytics and past posts | Not built yet. RF Media tracks the posts it publishes, but doesn't import their views or engagement |
| Disconnect | ✅ RF Media revokes its token at X (`POST /2/oauth2/revoke`) |

## 1. Create the X developer app (about 10 minutes)

1. Sign in at <https://developer.x.com> with the X account that will own the app (a company account is better than a personal one) and open the **Developer Portal**.
2. Create a **Project**, then an **App** inside it. X API v2 endpoints only work for apps that belong to a project.
3. In the app, open **User authentication settings → Set up** and choose:
   - **App permissions:** **Read and write** (posting needs write access).
   - **Type of App:** **Web App, Automated App or Bot**. This makes it a *confidential client*: RF Media authenticates to X's token endpoint with the client ID and secret (HTTP Basic), which is what it expects.
   - **Callback URI / Redirect URL:** one per environment, exactly `${APP_URL}/api/oauth/x/callback`:
     - `http://localhost:3000/api/oauth/x/callback`
     - `https://staging.<your-domain>/api/oauth/x/callback`
     - `https://<your-domain>/api/oauth/x/callback`
   - **Website URL:** `https://<your-domain>`. Add the terms (`/terms`) and privacy policy (`/privacy`) URLs too.
4. Save. X shows the **OAuth 2.0 Client ID and Client Secret** once: copy them now. You can regenerate the secret later under **Keys and tokens** if needed. (The API key/secret and bearer token on that page are for OAuth 1.0a and app-only access. RF Media doesn't use them.)

### Scopes RF Media requests

You don't pick scopes in the portal: RF Media asks for them when someone clicks Connect, and X shows them on its consent screen.

| Scope | Why |
|---|---|
| `tweet.read` | X requires it alongside `users.read` to read the signed-in profile |
| `users.read` | Identify the account that connects (`GET /2/users/me`) |
| `tweet.write` | Publish posts the team schedules and approves |
| `media.write` | Upload the photos in those posts |
| `offline.access` | Get a refresh token, so the connection survives X's 2-hour access tokens |

## 2. API access level

Connecting only needs the app above. **Posting** needs an X API access level whose limits include creating posts (`POST /2/tweets`) and uploading media (`POST /2/media/upload`) with user tokens. X changes its plans and prices from time to time, so check the current options on the Developer Portal's products/billing page before launch:

- Low or free levels have small monthly and daily caps on posts. They're enough for a live check, not for many customers.
- Pay-per-use access needs credits. When they run out, X answers `402`: RF Media shows "the X developer account has no API access or credits left for posting" and doesn't retry.
- Whatever the plan, X also limits each user (a daily post cap) and each 15-minute window. When X answers `429`, RF Media waits until the reset time X gives (`x-rate-limit-reset`, or `x-user-limit-24hour-reset` when the daily cap is the one used up) before retrying.

## 3. Configure RF Media

In `.env` (never commit it; never paste secrets into chat):

```bash
X_CLIENT_ID=...
X_CLIENT_SECRET=...
```

Restart the app. The X card on **Social accounts** now offers **Connect**. With either setting missing it shows "Not configured".

## 4. Live check, then switch on publishing

Direct publishing stays off until you've checked it in this environment:

1. Go to **Social accounts → X → Connect**, sign in with X and approve. The account appears with its name and avatar.
2. In the studio, create a short test post for the X account and use **Publish now**. Until publishing is switched on you get the reminder workflow. That's expected.
3. Add `x` to `FEATURE_PUBLISHING_PLATFORMS` (for example `FEATURE_PUBLISHING_PLATFORMS=linkedin,instagram,facebook,x`) and restart.
4. **Publish now** a text post, then a post with one or two photos. Check both appear on the X profile, and that RF Media marks them published with a working "View on platform" link. Delete the test posts on X if you like.
5. Disconnect the account and connect it again. On X, **Settings → Security and account access → Apps and sessions → Connected apps** should no longer list the earlier connection.

## How it works

- **Sign-in (PKCE).** The start route makes a random code verifier (64 characters) and keeps it in the short-lived, httpOnly `rf_oauth` cookie with the CSRF state. Only its SHA-256 challenge (`code_challenge_method=S256`) goes to `https://x.com/i/oauth2/authorize`. The callback sends the verifier with the code to `https://api.x.com/2/oauth2/token`, authenticated with HTTP Basic (client ID and secret). PKCE is a per-provider flag in `lib/integrations/oauth.ts`, so other providers are unaffected.
- **Tokens.** Access tokens last 2 hours. Before each publish or sync, `ensureAccessToken` renews a token with under 5 minutes left (`grant_type=refresh_token`). X *rotates* refresh tokens: each works once, so the new one is stored every time. If two jobs renew at the same moment, the one whose refresh token was already spent uses the token the other just stored instead of marking the account expired. If X refuses the refresh token (access revoked on X, or not used for a long time), the account is marked **expired** and the owners are asked to reconnect.
- **Publishing.** Text is the hook, caption, call to action and hashtags, the same as other platforms. It must fit X's 280 characters *as X counts them*: links count as 23, emoji and CJK characters as 2. The editor flags longer posts before scheduling. Photos are uploaded first, then the post is created with their `media_ids`.
- **Errors and retries.**
  - `401`: not retried; the account is marked expired.
  - `402` and `403` (no credits, missing access, duplicate post and the like): not retried, with X's reason.
  - `429`: retried after X's reset time.
  - `5xx`, and timeouts before the post is sent (for example during a photo upload): retried.
- **No double posts.** X has no idempotency key, so a retry can't be told apart from a new post. Once the post request has been sent, a timeout or lost connection is treated as **not retryable**. The message asks you to check the X profile before retrying. A run cut off at exactly the wrong moment (after X accepted the post, before RF Media saved it) can still post twice, as with LinkedIn.
- **Disconnect.** RF Media revokes the refresh token at `https://api.x.com/2/oauth2/revoke` (or the access token when there's no refresh token), which ends that connection only, and deletes the stored tokens. A failed revoke is logged and the disconnect goes ahead. You can also remove the app under **Connected apps** in X's settings.
