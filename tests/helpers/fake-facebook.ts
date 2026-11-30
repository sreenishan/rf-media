import { vi } from "vitest";

/**
 * A small stand-in for Facebook Login and the Pages API on graph.facebook.com, installed as the global
 * fetch. It records every call and lets a test queue failures and slow replies. It insists on the
 * Page's own token for Page calls (the person's token only works for /me and for asking for the Page
 * token), checks multi-photo posts attach photos uploaded unpublished, can post but lose the reply, and
 * can keep uploaded videos processing (not yet on the Page) for as long as a test needs. Like Facebook,
 * debug_token reports the person's long-lived token expiring in 60 days and the Page's token never.
 */
export type FakeReply = { status: number; body?: unknown; headers?: Record<string, string> };
type Endpoint = "code" | "exchange" | "debug" | "me" | "accounts" | "page_token" | "feed" | "photos" | "videos" | "published_posts";

export const graphError = (status: number, code: number, message = "fake Facebook error", extra: Record<string, unknown> = {}): FakeReply => ({
  status,
  body: { error: { message, type: "OAuthException", code, fbtrace_id: "fake", ...extra } },
});

export type FakePost = { id: string; kind: "text" | "photo" | "album" | "video"; params: Record<string, string>; created: string };

export class FakeFacebook {
  calls: { method: string; url: URL; body: string | null }[] = [];
  pageId = "1020304050";
  pageName = "Crumb & Co. Bakery";
  /** The person who signed in (their app-scoped ID, which /me gives for their token). */
  userId = "100020003000400";
  userToken = "long-user-token";
  /** The Page's token comes with an expiry, which Facebook gives when it's asked for with a short-lived token. */
  pageTokenExpires = false;
  /** Permissions the sign-in granted, as debug_token reports them. */
  grantedScopes = ["pages_show_list", "pages_read_engagement", "pages_manage_posts"];
  /** What the person may do on the Page, as /me/accounts lists it; null leaves the field out of the reply. */
  pageTasks: string[] | null = ["ADVERTISE", "ANALYZE", "CREATE_CONTENT", "MESSAGING", "MODERATE", "MANAGE"];
  /** More Pages the person shared at sign-in, listed after the main one (only /me/accounts knows them). */
  otherPages: { id: string; name: string; tasks: string[] | null }[] = [];
  /** Whether the person can still get the Page's token (they manage the Page and shared it). */
  pageAccess = true;
  /** Everything posted to the Page, newest first. */
  posts: FakePost[] = [];
  /** Photos uploaded with published=false, waiting to be attached. */
  unpublishedPhotos = new Map<string, Record<string, string>>();
  /** Post the next post but lose the reply, as when the connection times out. */
  dropNextReply = false;
  /**
   * Keep uploaded videos processing, as Facebook does for a while with a large file: they aren't on the
   * Page, or listed anywhere, until finishProcessing().
   */
  holdVideos = false;
  /** Videos uploaded while holdVideos was on, still processing. */
  processing: FakePost[] = [];
  /** Calls RF Media is waiting on right now, and the most there were at once, per endpoint. */
  inFlight: Partial<Record<Endpoint, number>> = {};
  maxInFlight: Partial<Record<Endpoint, number>> = {};
  private failures: Partial<Record<Endpoint, FakeReply[]>> = {};
  private delays: Partial<Record<Endpoint, number[]>> = {};
  private seq = 0;

  get pageToken() {
    return `page-token-${this.pageId}`;
  }

  failNext(endpoint: Endpoint, ...replies: FakeReply[]) {
    (this.failures[endpoint] ??= []).push(...replies);
  }

  /**
   * Answer the next calls to an endpoint only after these delays (ms), one per call in the order they
   * arrive; Infinity never answers. Like Facebook, a request is still carried out when the caller stops
   * waiting for it (a timeout), so a post can go live although RF Media never heard back.
   */
  slowNext(endpoint: Endpoint, ...delaysMs: number[]) {
    (this.delays[endpoint] ??= []).push(...delaysMs);
  }

  install() {
    vi.stubGlobal("fetch", vi.fn((input: string | URL, init?: RequestInit) => this.handle(new URL(String(input)), init)));
    return this;
  }

  /** Parameters POSTed to a path ending in `suffix` (without the access token), in order. */
  postsTo(suffix: string): Record<string, string>[] {
    return this.calls
      .filter((c) => c.method === "POST" && c.url.pathname.endsWith(suffix))
      .map((c) => Object.fromEntries([...new URLSearchParams(c.body ?? "")].filter(([k]) => k !== "access_token")));
  }

  /** Tokens used for calls to a path ending in `suffix`. */
  tokensFor(suffix: string) {
    return this.calls.filter((c) => c.url.pathname.endsWith(suffix)).map((c) => (c.method === "POST" ? new URLSearchParams(c.body ?? "").get("access_token") : c.url.searchParams.get("access_token")));
  }

  private reply({ status, body, headers }: FakeReply) {
    return new Response(body === undefined ? null : JSON.stringify(body), { status, headers });
  }
  private ok(body: unknown) {
    return this.reply({ status: 200, body });
  }
  private queued(endpoint: Endpoint) {
    const r = this.failures[endpoint]?.shift();
    return r ? this.reply(r) : null;
  }
  private newId() {
    return String(900000 + ++this.seq);
  }

  /** The videos still processing are done: they appear on the Page, dated when they were uploaded. */
  finishProcessing() {
    this.posts = [...this.processing, ...this.posts].sort((a, b) => b.created.localeCompare(a.created));
    this.processing = [];
  }

  /** Reads of a path ending in `suffix` (a Page's latest posts or videos, say). */
  readsOf(suffix: string) {
    return this.calls.filter((c) => c.method === "GET" && c.url.pathname.endsWith(suffix)).length;
  }

  private publish(kind: FakePost["kind"], params: Record<string, string>, id: string) {
    const post = { id, kind, params, created: new Date().toISOString().replace(/\.\d{3}Z$/, "+0000") };
    if (kind === "video" && this.holdVideos) this.processing.unshift(post);
    else this.posts.unshift(post);
    if (this.dropNextReply) {
      this.dropNextReply = false;
      throw new TypeError("fetch failed: socket hang up");
    }
  }

  /** The endpoint a call is for, where a test can slow it down. */
  private endpointOf(method: string, path: string, q: URLSearchParams): Endpoint | null {
    if (method === "POST") return (path.match(/^\/\w+\/(feed|photos|videos)$/)?.[1] as Endpoint | undefined) ?? null;
    if (path === "/me") return "me";
    if (path === `/${this.pageId}` && q.get("fields") === "access_token") return "page_token";
    if (path === `/${this.pageId}/published_posts`) return "published_posts";
    return null;
  }

  private count(endpoint: Endpoint, by: number) {
    const now = (this.inFlight[endpoint] ?? 0) + by;
    this.inFlight[endpoint] = now;
    this.maxInFlight[endpoint] = Math.max(this.maxInFlight[endpoint] ?? 0, now);
  }

  private handle(url: URL, init?: RequestInit): Promise<Response> {
    const method = init?.method ?? "GET";
    const body = typeof init?.body === "string" ? init.body : init?.body instanceof URLSearchParams ? init.body.toString() : null;
    this.calls.push({ method, url, body });
    const endpoint = this.endpointOf(method, url.pathname.replace(/^\/v\d+\.\d+/, ""), url.searchParams);
    const delay = (endpoint && this.delays[endpoint]?.shift()) || 0;
    // Facebook's side: carried out after the delay whether or not the caller is still waiting.
    const work = (async () => {
      if (delay === Infinity) await new Promise(() => {});
      else if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
      return this.respond(method, url, body);
    })();
    // The caller's side: the reply, unless its time limit (abort signal) ends the wait first.
    const signal = init?.signal;
    const reply = new Promise<Response>((resolve, reject) => {
      if (signal?.aborted) return reject(signal.reason);
      signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
      work.then(resolve, reject);
    });
    if (!endpoint) return reply;
    this.count(endpoint, 1);
    return reply.finally(() => this.count(endpoint, -1));
  }

  private async respond(method: string, url: URL, body: string | null): Promise<Response> {
    const q = url.searchParams;
    const form = new URLSearchParams(body ?? "");
    const path = url.pathname.replace(/^\/v\d+\.\d+/, "");
    if (url.host !== "graph.facebook.com" || path === url.pathname) return this.reply({ status: 404, body: { error: { message: `fake Facebook: no route for ${url}` } } });

    if (path === "/oauth/access_token" && method === "GET") {
      if (!q.get("client_secret") || !q.get("client_id")) return this.reply(graphError(400, 101, "Missing client_id or client_secret"));
      if (q.get("grant_type") === "fb_exchange_token") {
        if (q.get("fb_exchange_token") !== "short-user-token") return this.reply(graphError(400, 190, "Invalid OAuth access token"));
        return this.queued("exchange") ?? this.ok({ access_token: this.userToken, token_type: "bearer", expires_in: 5_184_000 });
      }
      if (!q.get("code")) return this.reply(graphError(400, 100, "Missing code"));
      return this.queued("code") ?? this.ok({ access_token: "short-user-token", token_type: "bearer", expires_in: 5400 });
    }

    const token = method === "POST" ? form.get("access_token") : q.get("access_token");
    if (!token) return this.reply(graphError(400, 104, "An access token is required"));

    if (path === "/debug_token") {
      const failed = this.queued("debug");
      if (failed) return failed;
      const input = q.get("input_token");
      const seconds = Math.floor(Date.now() / 1000);
      const data = { app_id: token.split("|")[0], is_valid: true, scopes: this.grantedScopes };
      if (input === this.pageToken) return this.ok({ data: { ...data, type: "PAGE", profile_id: this.pageId, expires_at: this.pageTokenExpires ? seconds + 3600 : 0 } });
      if (input === "short-user-token") return this.ok({ data: { ...data, type: "USER", user_id: this.userId, expires_at: seconds + 5400 } });
      return this.ok({ data: { ...data, type: "USER", user_id: this.userId, expires_at: seconds + 5_184_000 } });
    }

    // Whose token it is: the person's, or the Page's own.
    if (path === "/me" && (token === this.userToken || token === this.pageToken)) {
      return this.queued("me") ?? this.ok({ id: token === this.pageToken ? this.pageId : this.userId });
    }

    // Calls made with the person's token: their Pages, and each Page's own token.
    if (token === this.userToken) {
      if (path === "/me/accounts") {
        const picture = { data: { url: "https://scontent.xx.fbcdn.net/p.jpg" } };
        const row = (p: { id: string; name: string; tasks: string[] | null }) => ({ id: p.id, name: p.name, ...(p.tasks ? { tasks: p.tasks } : {}), picture });
        return this.queued("accounts") ?? this.ok({ data: [{ id: this.pageId, name: this.pageName, tasks: this.pageTasks }, ...this.otherPages].map(row) });
      }
      if (path === `/${this.pageId}` && q.get("fields") === "access_token") {
        const failed = this.queued("page_token");
        if (failed) return failed;
        return this.ok(this.pageAccess ? { access_token: this.pageToken, id: this.pageId } : { id: this.pageId });
      }
      return this.reply(graphError(400, 210, "A page access token is required to request this resource."));
    }
    if (token !== this.pageToken) return this.reply(graphError(401, 190, "Invalid OAuth access token"));

    const params = Object.fromEntries([...form].filter(([k]) => k !== "access_token"));
    if (method === "POST") {
      const m = path.match(/^\/(\w+)\/(feed|photos|videos)$/);
      if (!m) return this.reply(graphError(400, 100, `fake Facebook: no route for POST ${path}`));
      if (m[1] !== this.pageId) return this.reply(graphError(400, 100, "Unsupported post request. Object does not exist"));
      const failed = this.queued(m[2] as Endpoint);
      if (failed) return failed;

      if (m[2] === "photos") {
        if (!params.url) return this.reply(graphError(400, 324, "Requires upload file"));
        const id = this.newId();
        if (params.published === "false") {
          this.unpublishedPhotos.set(id, params);
          return this.ok({ id });
        }
        const postId = `${this.pageId}_${id}`;
        this.publish("photo", params, postId);
        return this.ok({ id, post_id: postId });
      }
      if (m[2] === "videos") {
        if (!params.file_url) return this.reply(graphError(400, 100, "file_url or source is required"));
        const id = this.newId();
        this.publish("video", params, id);
        return this.ok({ id });
      }
      // feed: text, or photos uploaded unpublished and attached here.
      const attached = Object.entries(params).filter(([k]) => k.startsWith("attached_media"));
      for (const [, v] of attached) {
        const fbid = (JSON.parse(v) as { media_fbid?: string }).media_fbid ?? "";
        if (!this.unpublishedPhotos.has(fbid)) return this.reply(graphError(400, 100, `Invalid media_fbid ${fbid}`));
      }
      if (!params.message && !attached.length) return this.reply(graphError(400, 100, "Missing message or attachment"));
      const postId = `${this.pageId}_${this.newId()}`;
      this.publish(attached.length ? "album" : "text", params, postId);
      return this.ok({ id: postId });
    }

    if (path === `/${this.pageId}/published_posts`) {
      const failed = this.queued("published_posts");
      if (failed) return failed;
      return this.ok({ data: this.posts.filter((p) => p.kind !== "video").map((p) => ({ id: p.id, message: p.params.message ?? p.params.caption, created_time: p.created, permalink_url: `https://www.facebook.com/${p.id.replace("_", "/posts/")}` })) });
    }
    if (path === `/${this.pageId}/videos`) {
      return this.ok({ data: this.posts.filter((p) => p.kind === "video").map((p) => ({ id: p.id, description: p.params.description, created_time: p.created, permalink_url: `/${this.pageId}/videos/${p.id}/` })) });
    }
    const one = this.posts.find((p) => path === `/${p.id}`);
    if (one && q.get("fields") === "permalink_url") {
      return this.ok({ id: one.id, permalink_url: one.kind === "video" ? `/${this.pageId}/videos/${one.id}/` : `https://www.facebook.com/${one.id.replace("_", "/posts/")}` });
    }
    return this.reply(graphError(400, 100, `fake Facebook: no route for GET ${path}`));
  }
}
