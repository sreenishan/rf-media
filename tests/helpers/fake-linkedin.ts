import { vi } from "vitest";

/**
 * A small stateful stand-in for LinkedIn's REST API, installed as the global fetch. It records
 * every call and every post created, answers image uploads, and lets a test queue failures
 * ("the next post call gets a 429 with Retry-After: 120"). Nothing leaves the machine.
 */
export type FakeReply = { status: number; body?: unknown; headers?: Record<string, string> };

export class FakeLinkedIn {
  calls: { method: string; url: string; body: unknown; auth: string | null }[] = [];
  posts: { id: string; body: Record<string, unknown> }[] = [];
  uploads: { url: string; bytes: number; contentType: string | null }[] = [];
  private failures: Record<string, FakeReply[]> = {};
  private nextId = 1000;

  /** Queue replies for the next calls to an endpoint ("posts", "images", "upload", "token"). */
  failNext(endpoint: "posts" | "images" | "upload" | "token", ...replies: FakeReply[]) {
    (this.failures[endpoint] ??= []).push(...replies);
  }

  install() {
    vi.stubGlobal("fetch", vi.fn((input: string | URL, init?: RequestInit) => this.handle(String(input), init)));
    return this;
  }

  private reply({ status, body, headers }: FakeReply) {
    return new Response(status === 204 || body === undefined ? null : JSON.stringify(body), { status, headers });
  }

  private queued(endpoint: string) {
    const r = this.failures[endpoint]?.shift();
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
      const q = this.queued("upload");
      if (q) return q;
      const bytes = init?.body instanceof Uint8Array ? init.body.byteLength : 0;
      this.uploads.push({ url, bytes, contentType: new Headers(init?.headers).get("content-type") });
      return this.reply({ status: 201 });
    }
    if (url.includes("/rest/images?action=initializeUpload")) {
      const q = this.queued("images");
      if (q) return q;
      const image = `urn:li:image:${this.nextId++}`;
      return this.reply({ status: 200, body: { value: { uploadUrl: `https://upload.fake-linkedin.test/${image}`, image } } });
    }
    if (url.includes("/rest/images/")) return this.reply({ status: 200, body: { status: "AVAILABLE" } });
    if (url.endsWith("/rest/posts") && method === "POST") {
      const q = this.queued("posts");
      if (q) return q;
      if (!new Headers(init?.headers).get("authorization")?.startsWith("Bearer ")) return this.reply({ status: 401, body: { message: "no token" } });
      const id = `urn:li:share:${this.nextId++}`;
      this.posts.push({ id, body: body as Record<string, unknown> });
      return this.reply({ status: 201, headers: { "x-restli-id": id } });
    }
    return this.reply({ status: 404, body: { message: `fake LinkedIn: no route for ${method} ${url}` } });
  }
}
