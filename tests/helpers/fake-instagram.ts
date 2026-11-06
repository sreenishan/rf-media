import { vi } from "vitest";
import { addDaysKey, ptDateKey, ptMidnight } from "@/lib/integrations/instagram-parse";

/**
 * A small stand-in for Instagram's login and Graph API (api.instagram.com and graph.instagram.com),
 * installed as the global fetch. It records every call and lets a test queue failures. Daily insights
 * are generated from the requested range, so any window gives consistent numbers.
 */
export type FakeReply = { status: number; body?: unknown; headers?: Record<string, string> };
type Endpoint = "code" | "exchange" | "refresh" | "me" | "media" | "media_insights" | "user_insights";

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
  profile: Record<string, unknown> = {
    id: "app-scoped-1",
    user_id: "17841400000000001",
    username: "crumbandco",
    name: "Crumb & Co.",
    account_type: "BUSINESS",
    profile_picture_url: "https://scontent.cdninstagram.com/v/p.jpg",
    followers_count: 1520,
  };
  media: FakeMedia[] = [];
  /** Media whose full metric set is rejected (as for posts from before the account went professional). */
  noViews = new Set<string>();
  private failures: Partial<Record<Endpoint, FakeReply[]>> = {};

  failNext(endpoint: Endpoint, ...replies: FakeReply[]) {
    (this.failures[endpoint] ??= []).push(...replies);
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

  private async handle(url: URL, init?: RequestInit): Promise<Response> {
    const method = init?.method ?? "GET";
    const body = typeof init?.body === "string" ? init.body : init?.body instanceof URLSearchParams ? init.body.toString() : null;
    this.calls.push({ method, url, body });
    const q = url.searchParams;
    const path = url.pathname;

    if (url.host === "api.instagram.com" && path === "/oauth/access_token" && method === "POST") {
      return (
        this.queued("code") ??
        this.ok({ data: [{ access_token: "short-token", user_id: "17841400000000001", permissions: "instagram_business_basic,instagram_business_manage_insights,instagram_business_content_publish" }] })
      );
    }
    if (url.host !== "graph.instagram.com") return this.reply({ status: 404, body: { error: { message: `fake Instagram: no host ${url.host}` } } });
    if (!q.get("access_token")) return this.reply({ status: 400, body: { error: { message: "An access token is required", code: 104 } } });

    if (path === "/access_token" && q.get("grant_type") === "ig_exchange_token") {
      return this.queued("exchange") ?? this.ok({ access_token: "long-token", token_type: "bearer", expires_in: 5183944 });
    }
    if (path === "/refresh_access_token" && q.get("grant_type") === "ig_refresh_token") {
      return this.queued("refresh") ?? this.ok({ access_token: "renewed-token", token_type: "bearer", expires_in: 5183944 });
    }
    if (path.endsWith("/me")) return this.queued("me") ?? this.ok(this.profile);

    if (path.endsWith("/me/media")) {
      const failed = this.queued("media");
      if (failed) return failed;
      const limit = Number(q.get("limit") ?? 25);
      const start = Number(q.get("after") ?? 0);
      const page = this.media.slice(start, start + limit);
      const more = start + limit < this.media.length;
      return this.ok({ data: page, paging: { cursors: { after: String(start + limit) }, ...(more && { next: "https://graph.instagram.com/next-page" }) } });
    }

    if (path.endsWith("/me/insights")) {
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
    return this.reply({ status: 404, body: { error: { message: `fake Instagram: no route for ${method} ${path}`, code: 100 } } });
  }

  static reachFor(day: string) {
    return 100 + Number(day.slice(-2));
  }
  static viewsFor(day: string) {
    return 300 + Number(day.slice(-2));
  }
}
