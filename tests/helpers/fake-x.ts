import { createHash } from "node:crypto";
import { vi } from "vitest";

/**
 * A small stateful stand-in for X's API v2 and OAuth 2.0 endpoints, installed as the global fetch. It
 * records every call, checks PKCE (the code verifier must match the challenge sent at sign-in) and the
 * confidential client's Basic auth, rotates refresh tokens the way X does (each works once), answers
 * media uploads and posts, and lets a test queue failures ("the next post call gets a 429"), including
 * timeouts. Nothing leaves the machine.
 */
export type FakeReply = { status: number; body?: unknown; headers?: Record<string, string> } | "timeout";
type Endpoint = "token" | "me" | "upload" | "metadata" | "tweets" | "revoke";

export const FAKE_X_CLIENT = { id: "x-test-client", secret: "x-test-secret" };
const basic = `Basic ${Buffer.from(`${FAKE_X_CLIENT.id}:${FAKE_X_CLIENT.secret}`).toString("base64")}`;

export class FakeX {
  calls: { method: string; url: string; body: unknown; auth: string | null }[] = [];
  tweets: { id: string; body: { text: string; media?: { media_ids: string[] } }; auth: string | null }[] = [];
  uploads: { id: string; bytes: number; contentType: string; fileName: string; category: string | null }[] = [];
  metadata: unknown[] = [];
  revoked: { token: string; hint: string | null }[] = [];
  user = { id: "1600000000000000001", username: "acmebakery", name: "Acme Bakery", profile_image_url: "https://pbs.twimg.com/profile_images/1/avatar_normal.jpg" };
  /** Authorization codes X would accept, with the code_challenge sent when each sign-in started. */
  codes = new Map<string, string>();
  /** Refresh tokens that still work (X accepts each one once). */
  refreshTokens = new Set<string>(["x-refresh-0"]);
  private failures: Partial<Record<Endpoint, FakeReply[]>> = {};
  private nextId = 1900000000000000000n;
  private issued = 0;

  failNext(endpoint: Endpoint, ...replies: FakeReply[]) {
    (this.failures[endpoint] ??= []).push(...replies);
  }

  install() {
    vi.stubGlobal("fetch", vi.fn((input: string | URL, init?: RequestInit) => this.handle(String(input), init)));
    return this;
  }

  private reply({ status, body, headers }: Exclude<FakeReply, "timeout">) {
    return new Response(status === 204 || body === undefined ? null : JSON.stringify(body), { status, headers });
  }

  private queued(endpoint: Endpoint) {
    const r = this.failures[endpoint]?.shift();
    if (!r) return null;
    if (r === "timeout") throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
    return this.reply(r);
  }

  private id() {
    return String(this.nextId++);
  }

  private tokens() {
    this.issued++;
    const refresh = `x-refresh-${this.issued}`;
    this.refreshTokens.add(refresh);
    return { token_type: "bearer", expires_in: 7200, access_token: `x-access-${this.issued}`, refresh_token: refresh, scope: "tweet.read tweet.write users.read media.write offline.access" };
  }

  private async handle(url: string, init?: RequestInit): Promise<Response> {
    const method = init?.method ?? "GET";
    const headers = new Headers(init?.headers);
    const auth = headers.get("authorization");
    let body: unknown = null;
    if (typeof init?.body === "string") {
      try {
        body = JSON.parse(init.body);
      } catch {
        body = init.body;
      }
    } else if (init?.body instanceof URLSearchParams) body = init.body.toString();
    this.calls.push({ method, url, body, auth });
    const bearer = auth?.startsWith("Bearer ") ? auth.slice(7) : null;
    const unauthorized = () => this.reply({ status: 401, body: { title: "Unauthorized", type: "about:blank", status: 401, detail: "Unauthorized" } });

    if (url === "https://api.x.com/2/oauth2/token" && method === "POST") {
      const q = this.queued("token");
      if (q) return q;
      if (auth !== basic) return this.reply({ status: 401, body: { error: "unauthorized_client", error_description: "Missing valid authorization header" } });
      const form = new URLSearchParams(String(body));
      if (form.has("client_secret")) return this.reply({ status: 400, body: { error: "invalid_request", error_description: "client_secret in body" } });
      if (form.get("grant_type") === "authorization_code") {
        const challenge = this.codes.get(form.get("code") ?? "");
        const verifier = form.get("code_verifier") ?? "";
        const sent = createHash("sha256").update(verifier).digest("base64url");
        if (!challenge || challenge !== sent || form.get("redirect_uri") !== "http://localhost:3000/api/oauth/x/callback") {
          return this.reply({ status: 400, body: { error: "invalid_request", error_description: "Value passed for the authorization code was invalid." } });
        }
        this.codes.delete(form.get("code")!);
        return this.reply({ status: 200, body: this.tokens() });
      }
      if (form.get("grant_type") === "refresh_token") {
        const used = form.get("refresh_token") ?? "";
        if (!this.refreshTokens.delete(used)) return this.reply({ status: 400, body: { error: "invalid_request", error_description: "Value passed for the token was invalid." } });
        return this.reply({ status: 200, body: this.tokens() });
      }
      return this.reply({ status: 400, body: { error: "unsupported_grant_type" } });
    }
    if (url === "https://api.x.com/2/oauth2/revoke" && method === "POST") {
      const q = this.queued("revoke");
      if (q) return q;
      if (auth !== basic) return this.reply({ status: 401, body: { error: "unauthorized_client" } });
      const form = new URLSearchParams(String(body));
      this.revoked.push({ token: form.get("token") ?? "", hint: form.get("token_type_hint") });
      return this.reply({ status: 200, body: { revoked: true } });
    }
    if (url.startsWith("https://api.x.com/2/users/me")) {
      const q = this.queued("me");
      if (q) return q;
      if (!bearer) return unauthorized();
      return this.reply({ status: 200, body: { data: this.user } });
    }
    if (url === "https://api.x.com/2/media/upload" && method === "POST") {
      const q = this.queued("upload");
      if (q) return q;
      if (!bearer) return unauthorized();
      const form = init?.body;
      if (!(form instanceof FormData)) return this.reply({ status: 400, body: { title: "Invalid Request", detail: "Expected multipart/form-data" } });
      const file = form.get("media");
      if (!(file instanceof Blob)) return this.reply({ status: 400, body: { title: "Invalid Request", detail: "media is required" } });
      if (file.size > 5 * 1024 * 1024) return this.reply({ status: 400, body: { title: "Invalid Request", detail: "File size exceeds 5MB" } });
      const id = this.id();
      this.uploads.push({ id, bytes: file.size, contentType: file.type, fileName: file instanceof File ? file.name : "", category: (form.get("media_category") as string | null) ?? null });
      return this.reply({ status: 200, body: { data: { id, media_key: `3_${id}`, size: file.size, expires_after_secs: 86400 } } });
    }
    if (url === "https://api.x.com/2/media/metadata" && method === "POST") {
      const q = this.queued("metadata");
      if (q) return q;
      this.metadata.push(body);
      return this.reply({ status: 200, body: { data: { associated_metadata: true } } });
    }
    if (url === "https://api.x.com/2/tweets" && method === "POST") {
      const q = this.queued("tweets");
      if (q) return q;
      if (!bearer) return unauthorized();
      const b = body as { text: string; media?: { media_ids: string[] } };
      const unknown = (b.media?.media_ids ?? []).find((m) => !this.uploads.some((u) => u.id === m));
      if (unknown) return this.reply({ status: 400, body: { title: "Invalid Request", detail: `Your media IDs are invalid: ${unknown}` } });
      const id = this.id();
      this.tweets.push({ id, body: b, auth });
      return this.reply({ status: 201, body: { data: { id, text: b.text, edit_history_tweet_ids: [id] } } });
    }
    return this.reply({ status: 404, body: { title: "Not Found", detail: `fake X: no route for ${method} ${url}` } });
  }
}
