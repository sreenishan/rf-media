import { vi } from "vitest";
import { createHmac } from "node:crypto";
import { addDaysKey, ptDateKey, ptMidnight } from "@/lib/integrations/instagram-parse";

/**
 * A small stand-in for Meta's Unified login and the Instagram API on graph.facebook.com,
 * installed as the global fetch. It records every call and lets a test queue failures. Daily insights
 * are generated from the requested range, so any window gives consistent numbers. Publishing follows
 * Meta's container flow: uploads, video processing (IN_PROGRESS for `videoChecks` status checks), and
 * an upload that can only be published once. System-user tokens never expire unless a test sets
 * `systemUserTokenDays`; those can be renewed with Meta's system-user refresh ("refresh") or its token
 * management API ("token_api").
 */
export type FakeReply = { status: number; body?: unknown; headers?: Record<string, string> };
/** "create" fails the next upload of any kind; "carousel" only the next carousel upload (made after its items). */
type Endpoint =
  | "code" | "debug" | "accounts" | "me" | "media" | "media_insights" | "user_insights" | "create" | "carousel" | "status" | "publish" | "permalink"
  | "refresh" | "token_api";

/** A publishing upload ("container"), as Instagram tracks it. */
export type FakeContainer = {
  id: string;
  params: Record<string, string>;
  status: "IN_PROGRESS" | "FINISHED" | "ERROR" | "EXPIRED" | "PUBLISHED";
  /** Status checks that still answer IN_PROGRESS (videos). */
  checksLeft: number;
  /** For a video that will fail processing: the error subcode it reports. */
  failWith?: number;
};

/** A Graph API error body, as Instagram sends it. */
export const graphError = (status: number, code: number, subcode?: number, message = "fake Instagram error"): FakeReply => ({
  status,
  body: { error: { message, type: "OAuthException", code, ...(subcode && { error_subcode: subcode }), fbtrace_id: "fake" } },
});

export type FakeMedia = {
  id: string;
  caption?: string;
  media_type: "IMAGE" | "VIDEO" | "CAROUSEL_ALBUM";
  media_product_type: "FEED" | "REELS" | "STORY";
  timestamp: string;
  permalink?: string;
  like_count?: number;
  comments_count?: number;
};

export class FakeInstagram {
  calls: { method: string; url: URL; body: string | null }[] = [];
  /** The Instagram professional account shared at sign-in (its id is what publishing paths must use). */
  profile: Record<string, unknown> = {
    id: "17841400000000001",
    username: "crumbandco",
    name: "Crumb & Co.",
    profile_picture_url: "https://scontent.cdninstagram.com/v/p.jpg",
    followers_count: 1520,
  };
  /** Permissions the sign-in granted, as debug_token reports them. */
  grantedScopes = ["instagram_basic", "instagram_manage_insights", "instagram_content_publish", "instagram_manage_messages", "instagram_manage_comments"];
  /** The business that granted access (from /me?fields=client_business_id), its Instagram accounts, and accounts linked to Pages. */
  clientBusinessId: string | null = null;
  businessInstagramIds: string[] = [];
  pageInstagramIds: string[] = [];
  /** Account IDs the token can't read (GET /{id} is refused, as for an account that wasn't shared). */
  unreadableIds = new Set<string>();
  /** Businesses the signed-in person manages (/me/businesses), with the Instagram accounts each owns. */
  managedBusinesses: { id: string; instagramIds: string[] }[] = [];
  /** The login configuration issues user tokens (short-lived, swapped for long-lived) instead of system-user tokens. */
  userTokens = false;
  /** How long the configuration's system-user tokens last, in days. null: they never expire (Meta's default). */
  systemUserTokenDays: number | null = null;
  /** Tokens Meta no longer accepts (debug_token says is_valid: false; the token API refuses them). */
  revokedTokens = new Set<string>();
  /** New tokens issued by renewing, in order. */
  renewedTokens: string[] = [];
  /** The app secret the token management API checks appsecret_proof against (the test environment's). */
  appSecret = "meta-test-secret";
  media: FakeMedia[] = [];
  /** Media whose full metric set is rejected (as for posts from before the account went professional). */
  noViews = new Set<string>();
  private failures: Partial<Record<Endpoint, FakeReply[]>> = {};

  // Publishing
  containers = new Map<string, FakeContainer>();
  /** Every post published, in order. */
  published: { mediaId: string; containerId: string; params: Record<string, string> }[] = [];
  /** How many status checks a new video upload answers IN_PROGRESS before it's processed. */
  videoChecks = 1;
  /** The next video upload fails processing with this subcode. */
  failNextVideoWith: number | null = null;
  /** Publish the next post but lose the reply, as when the connection times out. */
  dropNextPublishReply = false;
  /** Publish the next post but answer with this error, as Instagram can after a post did go live. */
  errorAfterNextPublish: FakeReply | null = null;
  private seq = 0;

  failNext(endpoint: Endpoint, ...replies: FakeReply[]) {
    (this.failures[endpoint] ??= []).push(...replies);
  }

  /** Instagram drops an upload: reading it then fails as for any object that doesn't exist. */
  forget(containerId: string) {
    this.containers.delete(containerId);
    this.unreadableIds.add(containerId);
  }

  private newId() {
    return `179${String(++this.seq).padStart(14, "0")}`;
  }

  /** Tokens a configuration issuing user tokens gives (the others are system-user tokens). */
  private isUserToken(token: string) {
    return token === "short-user-token" || token === "long-user-token";
  }

  /** A new system-user token, as renewing gives. */
  private renew() {
    const token = `system-user-token-${this.renewedTokens.length + 2}`;
    this.renewedTokens.push(token);
    return token;
  }

  /** POST /{ig-user-id}/media (create an upload) and /{ig-user-id}/media_publish. */
  private handlePublishing(path: string, form: URLSearchParams): Response {
    const m = path.match(/^\/v\d+\.\d+\/(\w+)\/(media|media_publish)$/);
    if (!m) return this.reply({ status: 404, body: { error: { message: `fake Instagram: no route for POST ${path}`, code: 100 } } });
    if (m[1] !== this.profile.id) return this.reply(graphError(400, 100, 33, "Unsupported post request. Object does not exist"));
    const params = Object.fromEntries([...form].filter(([k]) => k !== "access_token"));

    if (m[2] === "media") {
      const failed = (params.media_type === "CAROUSEL" ? this.queued("carousel") : null) ?? this.queued("create");
      if (failed) return failed;
      const id = this.newId();
      if (params.media_type === "CAROUSEL") {
        const children = (params.children ?? "").split(",").filter(Boolean);
        if (children.length < 2 || children.length > 20) return this.reply(graphError(400, 100, 2207028));
        if (children.some((c) => this.containers.get(c)?.status === "EXPIRED")) return this.reply(graphError(400, -2, 2207020, "The media you are trying to access has expired"));
        if (children.some((c) => this.containers.get(c)?.status !== "FINISHED")) return this.reply(graphError(400, 9007, 2207027, "The media is not ready for publishing"));
        this.containers.set(id, { id, params, status: "FINISHED", checksLeft: 0 });
      } else if (params.video_url) {
        this.containers.set(id, { id, params, status: "IN_PROGRESS", checksLeft: this.videoChecks, failWith: this.failNextVideoWith ?? undefined });
        this.failNextVideoWith = null;
      } else if (params.image_url) {
        this.containers.set(id, { id, params, status: "FINISHED", checksLeft: 0 });
      } else {
        return this.reply(graphError(400, 100, undefined, "image_url or video_url is required"));
      }
      return this.ok({ id });
    }

    const failed = this.queued("publish");
    if (failed) return failed;
    const c = this.containers.get(params.creation_id ?? "");
    if (!c) return this.reply(graphError(400, 24, 2207008, "The media builder does not exist or has expired"));
    if (c.status === "IN_PROGRESS") return this.reply(graphError(400, 9007, 2207027, "The media is not ready for publishing"));
    if (c.status === "PUBLISHED") return this.reply(graphError(400, 100, undefined, "fake Instagram: this upload was already published"));
    if (c.status !== "FINISHED") return this.reply(graphError(400, -2, 2207020, "The media has expired"));
    c.status = "PUBLISHED";
    const mediaId = this.newId();
    this.published.push({ mediaId, containerId: c.id, params: c.params });
    const type = c.params.media_type === "CAROUSEL" ? "CAROUSEL_ALBUM" : c.params.media_type === "REELS" ? "VIDEO" : "IMAGE";
    this.media.unshift({
      id: mediaId,
      caption: c.params.caption,
      media_type: type,
      media_product_type: c.params.media_type === "REELS" ? "REELS" : "FEED",
      timestamp: new Date().toISOString().replace(/\.\d{3}Z$/, "+0000"),
      permalink: `https://www.instagram.com/p/FAKE${this.seq}/`,
    });
    if (this.dropNextPublishReply) {
      this.dropNextPublishReply = false;
      throw new TypeError("fetch failed: socket hang up");
    }
    const error = this.errorAfterNextPublish;
    this.errorAfterNextPublish = null;
    return this.reply(error ?? { status: 200, body: { id: mediaId } });
  }

  install() {
    vi.stubGlobal("fetch", vi.fn((input: string | URL, init?: RequestInit) => this.handle(new URL(String(input)), init)));
    return this;
  }

  /** Calls whose path ends with `suffix`, optionally filtered by a query parameter. */
  callsTo(suffix: string, param?: [string, string]) {
    return this.calls.filter((c) => c.url.pathname.endsWith(suffix) && (!param || c.url.searchParams.get(param[0]) === param[1]));
  }

  private reply({ status, body, headers }: FakeReply) {
    return new Response(body === undefined ? null : JSON.stringify(body), { status, headers });
  }

  private queued(endpoint: Endpoint) {
    const r = this.failures[endpoint]?.shift();
    return r ? this.reply(r) : null;
  }

  private ok(body: unknown) {
    return this.reply({ status: 200, body });
  }

  /** Parameters POSTed to a path ending in `suffix` (without the access token), in order. */
  postsTo(suffix: string): Record<string, string>[] {
    return this.calls
      .filter((c) => c.method === "POST" && c.url.pathname.endsWith(suffix))
      .map((c) => Object.fromEntries([...new URLSearchParams(c.body ?? "")].filter(([k]) => k !== "access_token")));
  }

  private async handle(url: URL, init?: RequestInit): Promise<Response> {
    const method = init?.method ?? "GET";
    const body = typeof init?.body === "string" ? init.body : init?.body instanceof URLSearchParams ? init.body.toString() : null;
    this.calls.push({ method, url, body });
    const q = url.searchParams;
    const form = new URLSearchParams(body ?? "");
    const path = url.pathname;

    if (url.host !== "graph.facebook.com") return this.reply({ status: 404, body: { error: { message: `fake Instagram: no host ${url.host}` } } });
    // Unified login's code exchange: app ID and secret, no access token.
    if (/^\/v\d+\.\d+\/oauth\/access_token$/.test(path) && method === "GET") {
      // Meta's system-user refresh: a new 60-day token for a valid system-user token.
      if (q.get("grant_type") === "fb_exchange_token" && q.get("set_token_expires_in_60_days") === "true") {
        const failed = this.queued("refresh");
        if (failed) return failed;
        const old = q.get("fb_exchange_token") ?? "";
        if (!q.get("client_secret") || this.isUserToken(old) || this.revokedTokens.has(old)) return this.reply(graphError(400, 190, undefined, "Invalid OAuth access token"));
        return this.ok({ access_token: this.renew(), token_type: "bearer", expires_in: 5_184_000 });
      }
      // Swapping a short-lived user token for a long-lived one (configurations issuing user tokens).
      if (q.get("grant_type") === "fb_exchange_token") {
        if (!this.userTokens || q.get("fb_exchange_token") !== "short-user-token") return this.reply(graphError(400, 190, undefined, "Invalid OAuth access token"));
        return this.ok({ access_token: "long-user-token", token_type: "bearer", expires_in: 5_184_000 });
      }
      if (!q.get("client_secret") || !q.get("code")) return this.reply(graphError(400, 101, undefined, "Missing client_secret or code"));
      return this.queued("code") ?? this.ok(this.userTokens ? { access_token: "short-user-token", token_type: "bearer", expires_in: 5400 } : { access_token: "system-user-token", token_type: "bearer" });
    }
    if (!(method === "POST" ? form.get("access_token") : q.get("access_token"))) return this.reply({ status: 400, body: { error: { message: "An access token is required", code: 104 } } });

    // Meta's token management API: a new token made from the business's current one.
    const tokenApi = path.match(/^\/v\d+\.\d+\/(\w+)\/system_user_access_tokens$/);
    if (tokenApi && method === "POST") {
      const failed = this.queued("token_api");
      if (failed) return failed;
      const token = form.get("access_token") ?? "";
      if (this.revokedTokens.has(token)) return this.reply(graphError(400, 190, 460, "Error validating access token: the session has been invalidated"));
      if (!this.clientBusinessId || tokenApi[1] !== this.clientBusinessId) return this.reply(graphError(400, 100, 33, "Unsupported post request. Object does not exist"));
      if (form.get("appsecret_proof") !== createHmac("sha256", this.appSecret).update(token).digest("hex")) return this.reply(graphError(400, 100, undefined, "Invalid appsecret_proof provided in the API argument"));
      return this.ok({ access_token: this.renew() });
    }

    if (method === "POST") return this.handlePublishing(path, form);

    if (/\/debug_token$/.test(path)) {
      const failed = this.queued("debug");
      if (failed) return failed;
      const input = q.get("input_token") ?? "";
      const seconds = Math.floor(Date.now() / 1000);
      const base = { app_id: q.get("access_token")?.split("|")[0], scopes: this.grantedScopes, granular_scopes: this.grantedScopes.map((scope) => ({ scope, target_ids: [this.profile.id] })) };
      if (this.revokedTokens.has(input)) return this.ok({ data: { ...base, type: "SYSTEM_USER", is_valid: false, expires_at: 0, error: { code: 190, message: "The session has been invalidated." } } });
      if (this.isUserToken(input)) return this.ok({ data: { ...base, type: "USER", is_valid: true, expires_at: seconds + (input === "short-user-token" ? 5400 : 5_184_000) } });
      return this.ok({ data: { ...base, type: "SYSTEM_USER", is_valid: true, expires_at: this.systemUserTokenDays ? seconds + this.systemUserTokenDays * 86400 : 0 } });
    }
    if (path.endsWith("/me/assigned_instagram_accounts")) return this.queued("accounts") ?? this.ok({ data: [{ id: this.profile.id, username: this.profile.username }] });
    // Other places Meta may list the shared accounts (empty unless a test sets them).
    if (path.endsWith("/me") && q.get("fields")?.includes("client_business_id")) return this.ok({ id: "system-user-1", ...(this.clientBusinessId && { client_business_id: this.clientBusinessId }) });
    if (this.clientBusinessId && path.endsWith(`/${this.clientBusinessId}/owned_instagram_accounts`)) return this.ok({ data: this.businessInstagramIds.map((id) => ({ id })) });
    if (path.endsWith("/me/accounts")) return this.ok({ data: this.pageInstagramIds.map((id, i) => ({ id: `page-${i}`, instagram_business_account: { id } })) });
    // Businesses the person manages (user tokens with business_management), and their Instagram accounts.
    if (path.endsWith("/me/businesses")) return this.ok({ data: this.managedBusinesses.map((b) => ({ id: b.id })) });
    const bizIg = path.match(/\/(\w+)\/owned_instagram_accounts$/);
    const managed = bizIg && this.managedBusinesses.find((b) => b.id === bizIg[1]);
    if (managed) return this.ok({ data: managed.instagramIds.map((id) => ({ id })) });

    const mediaList = path.match(/^\/v\d+\.\d+\/(\d+)\/media$/);
    if (mediaList) {
      const failed = this.queued("media");
      if (failed) return failed;
      const limit = Number(q.get("limit") ?? 25);
      const start = Number(q.get("after") ?? 0);
      const page = this.media.slice(start, start + limit);
      const more = start + limit < this.media.length;
      return this.ok({ data: page, paging: { cursors: { after: String(start + limit) }, ...(more && { next: "https://graph.facebook.com/next-page" }) } });
    }

    // Account insights come per day; a post's insights have no period.
    if (/^\/v\d+\.\d+\/\d+\/insights$/.test(path) && q.get("period") === "day") {
      const failed = this.queued("user_insights");
      if (failed) return failed;
      const metric = q.get("metric");
      const since = new Date(Number(q.get("since")) * 1000);
      const until = new Date(Number(q.get("until")) * 1000);
      if (metric === "reach" && q.get("metric_type") === "time_series") {
        // One value per Pacific-time day in [since, until), each ending at the next midnight.
        const values = [];
        for (let k = ptDateKey(since); ptMidnight(k) < until; k = addDaysKey(k, 1)) {
          values.push({ value: FakeInstagram.reachFor(k), end_time: ptMidnight(addDaysKey(k, 1)).toISOString().replace(".000Z", "+0000") });
        }
        return this.ok({ data: [{ name: "reach", period: "day", values }] });
      }
      if (metric === "views" && q.get("metric_type") === "total_value") {
        return this.ok({ data: [{ name: "views", period: "day", total_value: { value: FakeInstagram.viewsFor(ptDateKey(since)) } }] });
      }
      return this.reply({ status: 400, body: { error: { message: `fake Instagram: unsupported insights ${metric}`, code: 100 } } });
    }

    const insight = path.match(/\/(\w+)\/insights$/);
    if (insight) {
      const failed = this.queued("media_insights");
      if (failed) return failed;
      const id = insight[1]!;
      const metrics = (q.get("metric") ?? "").split(",");
      if (this.noViews.has(id) && metrics.includes("views")) {
        return this.reply({ status: 400, body: { error: { message: "(#100) Incompatible metric for this media", code: 100 } } });
      }
      const n = Number(id.replace(/\D/g, "").slice(-3)) || 1;
      const value: Record<string, number> = { reach: n * 10, views: n * 20, likes: n * 2, comments: n, saved: n * 3, shares: n * 4 };
      return this.ok({ data: metrics.map((m) => ({ name: m, period: "lifetime", values: [{ value: value[m] ?? 0 }] })) });
    }

    // GET /{id}: an upload's status, or a published post's link.
    const node = path.match(/^\/v\d+\.\d+\/(\d+)$/);
    if (node) {
      const id = node[1]!;
      const fields = q.get("fields") ?? "";
      const container = this.containers.get(id);
      if (container && fields.includes("status_code")) {
        const failed = this.queued("status");
        if (failed) return failed;
        if (container.status === "IN_PROGRESS") {
          if (container.checksLeft > 0) container.checksLeft--;
          else container.status = container.failWith ? "ERROR" : "FINISHED";
        }
        const status = container.status === "ERROR" ? `Error: Media upload has failed with error code ${container.failWith}` : container.status;
        return this.ok({ id, status_code: container.status, status });
      }
      const post = this.media.find((p) => p.id === id);
      if (post && fields.includes("permalink")) return this.queued("permalink") ?? this.ok({ id, permalink: post.permalink });
      if (this.unreadableIds.has(id)) return this.reply(graphError(400, 100, 33, "Unsupported get request. Object does not exist, cannot be loaded due to missing permissions"));
      // Any other ID is read as the Instagram account itself (tests use made-up account IDs).
      if (!container && !post) return this.queued("me") ?? this.ok({ ...this.profile, id });
    }
    return this.reply({ status: 404, body: { error: { message: `fake Instagram: no route for ${method} ${path}`, code: 100 } } });
  }

  static reachFor(day: string) {
    return 100 + Number(day.slice(-2));
  }
  static viewsFor(day: string) {
    return 300 + Number(day.slice(-2));
  }
}
