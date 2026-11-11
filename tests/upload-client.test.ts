import { describe, expect, it, vi } from "vitest";
import { BLOCKED_BY_STORAGE, uploadMediaFile, type UploadDeps } from "@/lib/upload-client";
import { DIRECT_UPLOAD_MIN_BYTES, uploadMimeType } from "@/lib/upload-rules";
import { startDirectUpload } from "@/lib/direct-upload";

/** The browser side of uploading, with the network replaced: which path each file takes, and what people see. */
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const asset = { id: "asset-1", tags: "[]", createdAt: "2026-11-07T00:00:00.000Z" };
const big = (name = "reel.mp4", type = "video/mp4") => new File([new Uint8Array(DIRECT_UPLOAD_MIN_BYTES + 1)], name, { type });
const small = () => new File([new Uint8Array(1000)], "photo.jpg", { type: "image/jpeg" });

function network(routes: Record<string, (init: RequestInit) => Response>, put?: UploadDeps["put"]) {
  const sent: { path: string; init: RequestInit }[] = [];
  const deps: UploadDeps = {
    fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input);
      sent.push({ path, init: init ?? {} });
      const route = routes[path];
      if (!route) throw new Error(`no route ${path}`);
      return route(init ?? {});
    }) as typeof fetch,
    put:
      put ??
      vi.fn(async (_url: string, _file: Blob, _headers: Record<string, string>, onProgress: (f: number) => void) => {
        onProgress(0.5);
        onProgress(1);
        return { status: 200 };
      }),
    sha256: vi.fn(async () => "d".repeat(64)),
  };
  const bodyOf = (path: string) => JSON.parse(String(sent.find((s) => s.path === path)!.init.body));
  return { deps, sent, bodyOf };
}

describe("uploading from the browser", () => {
  it("sends small files through the app", async () => {
    const { deps, sent } = network({ "/api/media": () => json({ asset }) });
    expect(await uploadMediaFile(small(), { folder: "Shop" }, deps)).toEqual({ ok: true, asset, duplicate: false });
    expect(sent.map((s) => s.path)).toEqual(["/api/media"]);
    expect((sent[0]!.init.body as FormData).get("folder")).toBe("Shop");
  });

  it("sends large files straight to storage with progress, then registers them", async () => {
    const { deps, sent, bodyOf } = network({
      "/api/media/direct/start": () => json({ direct: true, uploadUrl: "https://bucket.test/put", headers: { "Content-Type": "video/mp4" }, token: "ticket" }),
      "/api/media/direct/finish": () => json({ asset }),
    });
    const progress: number[] = [];
    const result = await uploadMediaFile(big(), { folder: "Reels", meta: { width: 1080, height: 1920, duration: 30 }, onProgress: (f) => progress.push(f) }, deps);
    expect(result).toEqual({ ok: true, asset, duplicate: false });
    expect(sent.map((s) => s.path)).toEqual(["/api/media/direct/start", "/api/media/direct/finish"]);
    expect(bodyOf("/api/media/direct/start")).toEqual({ fileName: "reel.mp4", mimeType: "video/mp4", sizeBytes: DIRECT_UPLOAD_MIN_BYTES + 1, sha256: "d".repeat(64) });
    expect(deps.put).toHaveBeenCalledWith("https://bucket.test/put", expect.any(File), { "Content-Type": "video/mp4" }, expect.any(Function));
    expect(progress).toEqual([0.5, 1]);
    expect(bodyOf("/api/media/direct/finish")).toEqual({ token: "ticket", fileName: "reel.mp4", folder: "Reels", width: 1080, height: 1920, duration: 30 });
  });

  it("goes through the app when there's no bucket to send to", async () => {
    const { deps, sent } = network({ "/api/media/direct/start": () => json({ direct: false }), "/api/media": () => json({ asset }) });
    expect((await uploadMediaFile(big(), {}, deps)).ok).toBe(true);
    expect(sent.map((s) => s.path)).toEqual(["/api/media/direct/start", "/api/media"]);
    expect(deps.put).not.toHaveBeenCalled();
  });

  it("doesn't upload a file that's already in the library", async () => {
    const { deps } = network({ "/api/media/direct/start": () => json({ direct: true, duplicate: asset }) });
    expect(await uploadMediaFile(big(), {}, deps)).toEqual({ ok: true, asset, duplicate: true });
    expect(deps.put).not.toHaveBeenCalled();
  });

  it("keeps a file whose upload reply was lost: the app is asked once whether it arrived", async () => {
    const { deps, sent } = network(
      {
        "/api/media/direct/start": () => json({ direct: true, uploadUrl: "https://bucket.test/put", headers: {}, token: "ticket" }),
        "/api/media/direct/finish": () => json({ asset }),
      },
      async () => ({ status: 0 }),
    );
    expect(await uploadMediaFile(big(), { folder: "Reels" }, deps)).toEqual({ ok: true, asset, duplicate: false });
    expect(sent.map((s) => s.path)).toEqual(["/api/media/direct/start", "/api/media/direct/finish"]);
  });

  it("explains an upload the bucket blocked, and other failures", async () => {
    const start = () => json({ direct: true, uploadUrl: "https://bucket.test/put", headers: {}, token: "t" });
    // Blocked: the app is asked once, finds nothing arrived, and the person hears why.
    const blocked = network({ "/api/media/direct/start": start, "/api/media/direct/finish": () => json({ error: "The file didn't reach storage. Upload it again." }, 409) }, async () => ({ status: 0 }));
    expect(await uploadMediaFile(big(), {}, blocked.deps)).toEqual({ ok: false, error: BLOCKED_BY_STORAGE });
    expect(blocked.sent.filter((s) => s.path === "/api/media/direct/finish")).toHaveLength(1);
    const offlineToo = network({ "/api/media/direct/start": start }, async () => ({ status: 0 }));
    expect(await uploadMediaFile(big(), {}, offlineToo.deps)).toEqual({ ok: false, error: BLOCKED_BY_STORAGE });
    const refused = network({ "/api/media/direct/start": start }, async () => ({ status: 403 }));
    expect(await uploadMediaFile(big(), {}, refused.deps)).toEqual({ ok: false, error: expect.stringMatching(/failed \(403\)/) });
    const tooBig = network({ "/api/media/direct/start": () => json({ error: "File is too large. Max 300 MB for this type." }, 413) });
    expect(await uploadMediaFile(big(), {}, tooBig.deps)).toEqual({ ok: false, error: "File is too large. Max 300 MB for this type." });
    const offline = network({});
    expect(await uploadMediaFile(small(), {}, offline.deps)).toEqual({ ok: false, error: expect.stringMatching(/Network error/) });
  });

  it("shows the app's own reason for refusing a file, and a plain one when Vercel refuses a request that's too big", async () => {
    const full = "This workspace has used its 500 MB of file storage. Delete files you no longer need in Photos & videos, then try again.";
    const noRoom = network({ "/api/media": () => json({ error: full }, 413) });
    expect(await uploadMediaFile(small(), {}, noRoom.deps)).toEqual({ ok: false, error: full });
    const direct = network({ "/api/media/direct/start": () => json({ error: full }, 413) });
    expect(await uploadMediaFile(big(), {}, direct.deps)).toEqual({ ok: false, error: full });
    const vercel = network({ "/api/media": () => new Response("Request Entity Too Large", { status: 413 }) });
    expect(await uploadMediaFile(small(), {}, vercel.deps)).toEqual({ ok: false, error: "File is too large to upload here." });
  });

  it("shows why the app won't take an upload yet: an email address to verify, or uploads used up", async () => {
    const reasons = [
      [403, "Verify your email address before uploading files."],
      [429, "You've uploaded as many files as one person can in 30 days. You can upload again in about 12 days."],
      [429, "File storage has had all the uploads it allows in 30 days, for all workspaces together. You can upload again within a day. Files already uploaded keep working."],
      [413, "You have uploads that haven't finished yet. Wait for them to finish, or try again in about an hour."],
    ] as const;
    for (const [status, error] of reasons) {
      const viaApp = network({ "/api/media": () => json({ error }, status) });
      expect(await uploadMediaFile(small(), {}, viaApp.deps)).toEqual({ ok: false, error });
      const direct = network({ "/api/media/direct/start": () => json({ error }, status) });
      expect(await uploadMediaFile(big(), {}, direct.deps)).toEqual({ ok: false, error });
      expect(direct.deps.put).not.toHaveBeenCalled();
    }
  });

  it("works out the type from the file name when the browser doesn't know it", () => {
    expect(uploadMimeType({ name: "Clip.MOV", type: "" })).toBe("video/quicktime");
    expect(uploadMimeType({ name: "photo.jpeg", type: "" })).toBe("image/jpeg");
    expect(uploadMimeType({ name: "x.png", type: "image/png" })).toBe("image/png");
    expect(uploadMimeType({ name: "notes.txt", type: "" })).toBe("");
  });

  it("has no bucket to send to in local development", async () => {
    expect(await startDirectUpload({ workspaceId: "w", userId: "u" }, { fileName: "a.mp4", mimeType: "video/mp4", sizeBytes: 10 })).toEqual({ direct: false });
  });
});
