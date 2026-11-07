import http from "node:http";
import type { AddressInfo } from "node:net";
import { createHash, createHmac } from "node:crypto";

/**
 * A minimal S3-compatible server for tests, with path-style URLs: PUT, HEAD, GET (with Range) and
 * DELETE. Requests signed in the URL (presigned links, as browsers and Instagram use them) have
 * their AWS Signature V4 checked the way S3 and R2 check it, including expiry and the signed
 * headers, so a link the app signs wrongly fails here as it would in production. Requests the SDK
 * signs in headers are accepted as they are.
 */
export type FakeS3Request = { method: string; key: string; status: number; reason?: string; headers: http.IncomingHttpHeaders };

const xmlError = (code: string, message: string) => `<?xml version="1.0" encoding="UTF-8"?><Error><Code>${code}</Code><Message>${message}</Message></Error>`;
/** AWS's URI encoding: everything but A-Z a-z 0-9 - _ . ~ */
const awsEncode = (s: string) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

export class FakeS3 {
  objects = new Map<string, { body: Buffer; contentType: string }>();
  requests: FakeS3Request[] = [];
  url = "";
  private server = http.createServer((req, res) => void this.handle(req, res));

  constructor(
    public bucket: string,
    private creds: { accessKeyId: string; secretAccessKey: string },
  ) {}

  async start() {
    await new Promise<void>((resolve) => this.server.listen(0, "127.0.0.1", resolve));
    this.url = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
    return this;
  }

  async stop() {
    this.server.closeAllConnections();
    await new Promise((resolve) => this.server.close(resolve));
  }

  private async handle(req: http.IncomingMessage, res: http.ServerResponse) {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const body = Buffer.concat(chunks);
    const url = new URL(req.url ?? "/", this.url);
    const [, bucket, ...rest] = url.pathname.split("/");
    const key = rest.map(decodeURIComponent).join("/");
    const method = req.method ?? "GET";
    const reply = (status: number, headers: Record<string, string | number> = {}, payload?: Buffer | string, reason?: string) => {
      this.requests.push({ method, key, status, reason, headers: req.headers });
      res.writeHead(status, headers);
      res.end(method === "HEAD" ? undefined : payload);
    };
    const xml = { "Content-Type": "application/xml" };

    if (bucket !== this.bucket) return reply(404, xml, xmlError("NoSuchBucket", "The specified bucket does not exist."), "no such bucket");
    if (url.searchParams.has("X-Amz-Signature")) {
      const problem = this.checkLink(method, url, req.headers);
      if (problem) return reply(403, xml, xmlError(problem === "expired" ? "AccessDenied" : "SignatureDoesNotMatch", problem), problem);
    }

    const obj = this.objects.get(key);
    if (method === "PUT") {
      this.objects.set(key, { body, contentType: String(req.headers["content-type"] ?? "application/octet-stream") });
      return reply(200, { ETag: `"${createHash("md5").update(body).digest("hex")}"` });
    }
    if (method === "DELETE") {
      this.objects.delete(key);
      return reply(204);
    }
    if (method !== "GET" && method !== "HEAD") return reply(405);
    if (!obj) return reply(404, xml, xmlError("NoSuchKey", "The specified key does not exist."), "no such key");
    const range = method === "GET" ? /^bytes=(\d+)-(\d*)$/.exec(String(req.headers.range ?? "")) : null;
    if (range) {
      const start = Number(range[1]);
      const end = Math.min(range[2] ? Number(range[2]) : obj.body.length - 1, obj.body.length - 1);
      const part = obj.body.subarray(start, end + 1);
      return reply(206, { "Content-Type": obj.contentType, "Content-Length": part.length, "Content-Range": `bytes ${start}-${end}/${obj.body.length}` }, part);
    }
    return reply(200, { "Content-Type": obj.contentType, "Content-Length": obj.body.length, ETag: '"etag"', "Last-Modified": new Date().toUTCString() }, obj.body);
  }

  /** Signature V4 for a presigned URL. Returns why it's refused, or null when it's valid. */
  private checkLink(method: string, url: URL, headers: http.IncomingHttpHeaders): string | null {
    const q = url.searchParams;
    if (q.get("X-Amz-Algorithm") !== "AWS4-HMAC-SHA256") return "unsupported algorithm";
    const amzDate = q.get("X-Amz-Date") ?? "";
    const d = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(amzDate);
    if (!d) return "bad date";
    const signedAt = Date.UTC(+d[1]!, +d[2]! - 1, +d[3]!, +d[4]!, +d[5]!, +d[6]!);
    if (Date.now() > signedAt + Number(q.get("X-Amz-Expires")) * 1000) return "expired";
    const [accessKey, day, region, service, terminator] = (q.get("X-Amz-Credential") ?? "").split("/");
    if (accessKey !== this.creds.accessKeyId || !day || !region || !service || terminator !== "aws4_request") return "unknown credential";

    const signedHeaders = (q.get("X-Amz-SignedHeaders") ?? "").split(";");
    const canonicalQuery = [...q.entries()]
      .filter(([k]) => k !== "X-Amz-Signature")
      .map(([k, v]) => [awsEncode(k), awsEncode(v)] as const)
      .sort((a, b) => (a[0] === b[0] ? (a[1] < b[1] ? -1 : 1) : a[0] < b[0] ? -1 : 1))
      .map(([k, v]) => `${k}=${v}`)
      .join("&");
    const canonicalHeaders = signedHeaders.map((h) => `${h}:${String(headers[h] ?? "").trim().replace(/\s+/g, " ")}\n`).join("");
    const canonicalRequest = [method, url.pathname, canonicalQuery, canonicalHeaders, signedHeaders.join(";"), q.get("X-Amz-Content-Sha256") ?? "UNSIGNED-PAYLOAD"].join("\n");
    const stringToSign = ["AWS4-HMAC-SHA256", amzDate, `${day}/${region}/${service}/aws4_request`, createHash("sha256").update(canonicalRequest).digest("hex")].join("\n");
    let signingKey = createHmac("sha256", `AWS4${this.creds.secretAccessKey}`).update(day).digest();
    for (const part of [region, service, "aws4_request"]) signingKey = createHmac("sha256", signingKey).update(part).digest();
    return createHmac("sha256", signingKey).update(stringToSign).digest("hex") === q.get("X-Amz-Signature") ? null : "signature does not match";
  }
}
