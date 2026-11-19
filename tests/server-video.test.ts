import { describe, expect, it } from "vitest";
import { renderVideoMp4 } from "@/lib/design/server-video";
import { fallbackScenes, PLAN_VIDEO_SECONDS } from "@/lib/plan-video";
import type { Design } from "@/lib/design/types";

describe("making a video on the server", () => {
  it("draws the scenes and encodes a 12-second H.264 MP4", async () => {
    const slides = fallbackScenes({ title: "Fresh sourdough", hook: "Fresh sourdough every morning.", caption: "Baked by hand. Real butter only.", cta: "Visit us today." });
    const design: Design = { style: "neon", mode: "video", size: "story", slides, brand: { name: "Bloom", initials: "B", handle: "", site: "", color: "" } };
    const started = Date.now();
    const v = await renderVideoMp4(design, PLAN_VIDEO_SECONDS);
    console.log(`server video: ${slides.length} scenes, ${v.mp4.length} bytes, ${Date.now() - started} ms`);
    expect(v).toMatchObject({ width: 720, height: 1280, seconds: slides.length * PLAN_VIDEO_SECONDS });
    expect(v.mp4.subarray(4, 8).toString()).toBe("ftyp");
    expect(v.mp4.includes(Buffer.from("avc1"))).toBe(true);
  }, 60_000);
});
