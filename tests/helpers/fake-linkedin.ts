import { vi } from "vitest";

/**
 * A small stateful stand-in for LinkedIn's REST API, installed as the global fetch. It records
 * every call and every post created, answers image uploads, and lets a test queue failures
 * ("the next post call gets a 429 with Retry-After: 120"). Nothing leaves the machine.
 */
export type FakeReply = {
  status: number;
  body?: unknown;
  headers?: Record<string, string>;
  /**
   * The connection drops instead of answering: "before" LinkedIn gets the post, or "after" LinkedIn has
   * created it (the post is live, but its answer never arrives).
   */
  drop?: "before" | "after";
};
type Endpoint = "posts" | "images" | "upload" | "token";

export class FakeLinkedIn {
  calls: { method: string; url: string; body: unknown; auth: string | null }[] = [];
  posts: { id: string; body: Record<string, unknown> }[] = [];
  uploads: { url: string; bytes: number; contentType: string | null }[] = [];
  /** Refuse a post whose text LinkedIn already has, as LinkedIn does: 422 "Content is a duplicate of urn:li:share:…". */
  rejectDuplicates = false;
  /** Answer an endpoint's calls only after this many milliseconds (to use up a publish's time). The caller can still give up. */
  delays: Partial<Record<Endpoint, number>> = {};
  /** Images LinkedIn no longer has: checking one answers 404. */
  forgottenImages = new Set<string>();
  private failures: Partial<Record<Endpoint, FakeReply[]>> = {};
  private nextId = 1000;

  /** Queue replies for the next calls to an endpoint ("posts", "images", "upload", "token"). */
  failNext(endpoint: Endpoint, ...replies: FakeReply[]) {
    (this.failures[endpoint] ??= []).push(...replies);
  }

  install() {
    vi.stubGlobal("fetch", vi.fn((input: string | URL, init?: RequestInit) => this.handle(String(input), init)));
    return this;
  }

  private reply({ status, body, headers }: FakeReply) {
    return new Response(status === 204 || body === undefined ? null : JSON.stringify(body), { status, headers });
  }

  /** Waits out the endpoint's delay, unless the caller gives up first (its AbortSignal), as a real server's answer would be abandoned. */
  private async wait(endpoint: Endpoint, signal?: AbortSignal | null) {
    const ms = this.delays[endpoint];
    if (!ms) return;
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(resolve, ms);
      signal?.addEventListener(
        "abort",
        () => {
          clearTimeout(timer);
          reject(signal.reason ?? new DOMException("The operation was aborted.", "AbortError"));
        },
        { once: true },
      );
    });
  }

  private queued(endpoint: Endpoint) {
    const r = this.failures[endpoint]?.shift();
    if (r?.drop) throw new TypeError("fetch failed");
    return r ? this.reply(r) : null;
  }

  private async handle(url: string, init?: RequestInit): Promise<Response> {
    const method = init?.method ?? "GET";
    let body: unknown = null;
    if (typeof init?.body === "string") {
      try {
        body = JSON.parse(init.body);
      } catch {
        body = init.body;
      }
    }
    this.calls.push({ method, url, body, auth: new Headers(init?.headers).get("authorization") });

    if (url.includes("/oauth/v2/accessToken")) {
      return this.queued("token") ?? this.reply({ status: 200, body: { access_token: "refreshed-token", expires_in: 5184000 } });
    }
    if (url.startsWith("https://upload.fake-linkedin.test/")) {
      await this.wait("upload", init?.signal);
      const q = this.queued("upload");
      if (q) return q;
      const bytes = init?.body instanceof Uint8Array ? init.body.byteLength : 0;
      this.uploads.push({ url, bytes, contentType: new Headers(init?.headers).get("content-type") });
      return this.reply({ status: 201 });
    }
    if (url.includes("/rest/images?action=initializeUpload")) {
      await this.wait("images", init?.signal);
      const q = this.queued("images");
      if (q) return q;
      const image = `urn:li:image:${this.nextId++}`;
      return this.reply({ status: 200, body: { value: { uploadUrl: `https://upload.fake-linkedin.test/${image}`, image } } });
    }
    if (url.includes("/rest/images/")) {
      const urn = decodeURIComponent(url.split("/rest/images/")[1]!.split("?")[0]!);
      if (this.forgottenImages.has(urn)) return this.reply({ status: 404, body: { message: "Not found" } });
      return this.reply({ status: 200, body: { status: "AVAILABLE" } });
    }
    if (url.endsWith("/rest/posts") && method === "POST") {
      await this.wait("posts", init?.signal);
      const next = this.failures.posts?.shift();
      if (next?.drop === "before") throw new TypeError("fetch failed");
      if (next && !next.drop) return this.reply(next);
      if (!new Headers(init?.headers).get("authorization")?.startsWith("Bearer ")) return this.reply({ status: 401, body: { message: "no token" } });
      const post = body as Record<string, unknown>;
      const same = this.rejectDuplicates ? this.posts.find((p) => p.body.commentary === post.commentary) : undefined;
      if (same) return this.reply({ status: 422, body: { message: `Content is a duplicate of ${same.id}`, status: 422 } });
      const id = `urn:li:share:${this.nextId++}`;
      this.posts.push({ id, body: post });
      if (next?.drop === "after") throw new TypeError("fetch failed");
      return this.reply({ status: 201, headers: { "x-restli-id": id } });
    }
    return this.reply({ status: 404, body: { message: `fake LinkedIn: no route for ${method} ${url}` } });
  }
}
