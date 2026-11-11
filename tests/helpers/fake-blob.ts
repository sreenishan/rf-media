import { createHmac } from "node:crypto";

type BlobSdk = typeof import("@vercel/blob");

/**
 * A stand-in for a private Vercel Blob store, for tests. It replaces the SDK calls that go over the
 * network (put, head, get, del, issueSignedToken) and keeps the real presignUrl, so links are signed
 * exactly as the SDK signs them. fetch() then plays Vercel's side of a signed link: it re-derives the
 * signing key from the store's secret, checks the signature, expiry, path and upload limits, and
 * stores or returns the file, the way the CDN and the Blob API do.
 */
type StoredBlob = { data: Buffer; contentType: string };
type SignedScope = { storeId: string; pathname: string; operations: string[]; validUntil: number; allowedContentTypes?: string[]; maximumSizeInBytes?: number };
type SdkFn = "put" | "head" | "get" | "del" | "issueSignedToken";

/** The query keys a signed link's signature covers (as @vercel/blob 2.9 signs them). */
const SIGNED_KEYS = [
  "vercel-blob-add-random-suffix",
  "vercel-blob-allow-overwrite",
  "vercel-blob-allowed-content-types",
  "vercel-blob-cache-control-max-age",
  "vercel-blob-callback-token-payload",
  "vercel-blob-callback-url",
  "vercel-blob-if-match",
  "vercel-blob-maximum-size-in-bytes",
  "vercel-blob-ttl-days",
  "vercel-blob-valid-until",
];
const TYPES: Record<string, string> = { jpg: "image/jpeg", png: "image/png", webp: "image/webp", gif: "image/gif", mp4: "video/mp4", mov: "video/quicktime" };
const typeOf = (pathname: string) => TYPES[pathname.split(".").pop()?.toLowerCase() ?? ""] ?? "application/octet-stream";

const b64url = (b: Buffer) => b.toString("base64url");
const hmac = (key: string, data: string) => b64url(createHmac("sha256", key).update(data).digest());
const byUtf8 = (a: string, b: string) => Buffer.compare(Buffer.from(a), Buffer.from(b));

export class FakeBlob {
  objects = new Map<string, StoredBlob>();
  /** Every SDK call the app made, with its options. */
  calls: { fn: SdkFn; pathname?: string; options: Record<string, unknown> }[] = [];
  /** Every request made to a signed link, and why it was refused. */
  requests: { method: string; url: URL; headers: Record<string, string>; status: number; reason?: string }[] = [];
  /** Answer reads with the whole file even when only the start was asked for, as some servers do. */
  ignoreRange = false;
  /** How many chunks of a file were sent before the reader stopped. */
  chunksSent = 0;
  /** Runs as each SDK call arrives, e.g. to move a fake clock on as if the call took a while. */
  onCall: ((fn: SdkFn, pathname: string | undefined) => void) | null = null;
  private secret = "store-signing-secret";
  private failures: Partial<Record<SdkFn, Error[]>> = {};
  private stuck = new Map<string, Error>();

  constructor(public storeId: string) {}

  failNext(fn: SdkFn, error: Error) {
    (this.failures[fn] ??= []).push(error);
  }

  /** Every `fn` call for this one path fails until recover(), as when storage keeps refusing one file. */
  failAlways(fn: SdkFn, pathname: string, error: Error) {
    this.stuck.set(`${fn} ${pathname}`, error);
  }

  recover() {
    this.stuck.clear();
    this.failures = {};
  }

  callsTo(fn: SdkFn) {
    return this.calls.filter((c) => c.fn === fn);
  }

  private record(fn: SdkFn, pathname: string | undefined, options: Record<string, unknown> = {}) {
    this.calls.push({ fn, pathname, options });
    this.onCall?.(fn, pathname);
    const failure = this.failures[fn]?.shift() ?? this.stuck.get(`${fn} ${pathname}`);
    if (failure) throw failure;
  }

  /** The SDK as the app sees it: the real module, with the network calls answered by this store. */
  sdk(real: BlobSdk): BlobSdk {
    const fake = this;
    return {
      ...real,
      async put(pathname: string, body: unknown, options: { access: string; contentType?: string; allowOverwrite?: boolean; addRandomSuffix?: boolean }) {
        fake.record("put", pathname, options);
        if (options.access !== "private") throw new real.BlobError("this store is private");
        if (fake.objects.has(pathname) && !options.allowOverwrite) throw new real.BlobError("This blob already exists");
        fake.objects.set(pathname, { data: Buffer.from(body as Buffer), contentType: options.contentType ?? typeOf(pathname) });
        return { url: fake.blobUrl(pathname), downloadUrl: `${fake.blobUrl(pathname)}?download=1`, pathname, contentType: options.contentType ?? typeOf(pathname), contentDisposition: "inline", etag: '"1"' };
      },
      async head(pathname: string, options?: Record<string, unknown>) {
        fake.record("head", pathname, options);
        const blob = fake.objects.get(pathname);
        if (!blob) throw new real.BlobNotFoundError();
        return { size: blob.data.length, contentType: blob.contentType, pathname, url: fake.blobUrl(pathname), downloadUrl: fake.blobUrl(pathname), uploadedAt: new Date(), contentDisposition: "inline", cacheControl: "public, max-age=2592000", etag: '"1"' };
      },
      async get(pathname: string, options: { access: string; useCache?: boolean; headers?: Record<string, string> }) {
        fake.record("get", pathname, options);
        if (options.access !== "private") throw new real.BlobError("this store is private");
        const blob = fake.objects.get(pathname);
        if (!blob) return null;
        const range = /^bytes=0-(\d+)$/.exec(options.headers?.Range ?? "");
        const data = range && !fake.ignoreRange ? blob.data.subarray(0, Number(range[1]) + 1) : blob.data;
        return {
          statusCode: 200,
          stream: fake.streamOf(data),
          headers: new Headers({ "content-type": blob.contentType }),
          blob: { url: fake.blobUrl(pathname), downloadUrl: fake.blobUrl(pathname), pathname, contentType: blob.contentType, size: data.length, contentDisposition: "inline", cacheControl: "", uploadedAt: new Date(), etag: '"1"' },
        };
      },
      async del(pathname: string | string[], options?: Record<string, unknown>) {
        for (const p of [pathname].flat()) {
          fake.record("del", p, options);
          fake.objects.delete(p);
        }
      },
      async issueSignedToken(options: { pathname?: string; operations?: string[]; validUntil?: number; allowedContentTypes?: string[]; maximumSizeInBytes?: number }) {
        fake.record("issueSignedToken", options.pathname, options);
        const now = Date.now();
        const validUntil = options.validUntil ?? now + 3600_000;
        if (!Number.isInteger(validUntil) || validUntil <= now) throw new real.BlobError("validUntil must be in the future");
        if (validUntil > now + 7 * 24 * 3600_000) throw new real.BlobError("validUntil can be at most 7 days from now");
        const scope: SignedScope = {
          storeId: `store_${fake.storeId}`,
          pathname: options.pathname ?? "*",
          operations: options.operations ?? ["get"],
          validUntil,
          ...(options.allowedContentTypes ? { allowedContentTypes: options.allowedContentTypes } : {}),
          ...(options.maximumSizeInBytes ? { maximumSizeInBytes: options.maximumSizeInBytes } : {}),
        };
        const payload = b64url(Buffer.from(JSON.stringify(scope)));
        const delegationToken = `${payload}.${hmac(fake.secret, payload)}`;
        return { delegationToken, clientSigningToken: hmac(fake.secret, delegationToken), validUntil };
      },
    } as unknown as BlobSdk;
  }

  blobUrl(pathname: string) {
    return `https://${this.storeId}.private.blob.vercel-storage.com/${pathname}`;
  }

  /** The file in chunks of 64 KB, counting how many the reader takes. */
  private streamOf(data: Buffer): ReadableStream<Uint8Array> {
    let offset = 0;
    this.chunksSent = 0;
    return new ReadableStream({
      pull: (controller) => {
        if (offset >= data.length) return controller.close();
        controller.enqueue(new Uint8Array(data.subarray(offset, offset + 65_536)));
        offset += 65_536;
        this.chunksSent++;
      },
    });
  }

  /** A request to a signed link: an upload to the Blob API, or a download from the store's CDN host. */
  async fetch(input: string | URL, init: { method?: string; headers?: Record<string, string>; body?: Uint8Array | Buffer } = {}): Promise<Response> {
    const url = new URL(String(input));
    const method = init.method ?? "GET";
    const headers = Object.fromEntries(Object.entries(init.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
    const done = (status: number, reason?: string, body?: BodyInit, type = "application/json") => {
      this.requests.push({ method, url, headers, status, reason });
      return new Response(body ?? (reason ? JSON.stringify({ error: { message: reason } }) : null), { status, headers: { "content-type": type } });
    };

    let operation: "get" | "put";
    let pathname: string;
    if (method === "PUT" && url.origin === "https://vercel.com" && url.pathname === "/api/blob/") {
      operation = "put";
      pathname = url.searchParams.get("pathname") ?? "";
    } else if (method === "GET" && url.hostname === `${this.storeId}.private.blob.vercel-storage.com`) {
      operation = "get";
      pathname = decodeURIComponent(url.pathname.slice(1));
    } else {
      return done(404, `no route for ${method} ${url.origin}${url.pathname}`);
    }

    // The signing key behind the link: issued by this store, still valid, for this operation and path.
    const delegation = url.searchParams.get("vercel-blob-delegation") ?? "";
    const dot = delegation.lastIndexOf(".");
    if (dot < 0 || hmac(this.secret, delegation.slice(0, dot)) !== delegation.slice(dot + 1)) return done(403, "unknown signing key");
    const scope = JSON.parse(Buffer.from(delegation.slice(0, dot), "base64url").toString()) as SignedScope;
    if (scope.storeId !== `store_${this.storeId}`) return done(403, "another store's key");
    if (Date.now() > scope.validUntil) return done(403, "expired");
    if (!scope.operations.includes(operation)) return done(403, `key not valid for ${operation}`);
    if (scope.pathname !== "*" && scope.pathname !== pathname) return done(403, "key not valid for this path");

    // The link's own signature, over the operation, the path and the limits in the link.
    const lines = [`operation=${operation}`, `pathname=${pathname}`];
    for (const k of SIGNED_KEYS) {
      const v = url.searchParams.get(k);
      if (v) lines.push(`${k}=${v}`);
    }
    const expected = hmac(hmac(this.secret, delegation), lines.sort(byUtf8).join("\n"));
    if (url.searchParams.get("vercel-blob-signature") !== expected) return done(403, "signature does not match");
    const until = url.searchParams.get("vercel-blob-valid-until");
    if (until && Date.now() > Number(until)) return done(403, "expired");

    if (operation === "get") {
      const blob = this.objects.get(pathname);
      if (!blob) return done(404, "not found");
      return done(200, undefined, new Uint8Array(blob.data), blob.contentType);
    }

    if (headers["x-vercel-blob-access"] !== "private") return done(400, "access must be private for this store");
    const body = Buffer.from(init.body ?? new Uint8Array());
    const max = Math.min(Number(url.searchParams.get("vercel-blob-maximum-size-in-bytes") ?? Infinity), scope.maximumSizeInBytes ?? Infinity);
    if (body.length > max) return done(400, `the file length cannot be greater than ${max}`);
    const contentType = typeOf(pathname) !== "application/octet-stream" ? typeOf(pathname) : (headers["x-content-type"] ?? "application/octet-stream");
    const allowed = [url.searchParams.get("vercel-blob-allowed-content-types")?.split(","), scope.allowedContentTypes].filter((l): l is string[] => !!l);
    if (allowed.some((list) => !list.includes(contentType))) return done(400, `contentType ${contentType} is not allowed`);
    if (url.searchParams.get("vercel-blob-allow-overwrite") !== "true" && this.objects.has(pathname)) return done(400, "This blob already exists");
    this.objects.set(pathname, { data: body, contentType });
    return done(200, undefined, JSON.stringify({ url: this.blobUrl(pathname), pathname, contentType }));
  }
}
