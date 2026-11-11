import { afterEach, describe, expect, it, vi } from "vitest";
import { fit, markWords, squeeze, partsHeight, type Part, type TextCtx } from "@/lib/design/text";
import { MIN_VIDEO_SECONDS, SCENE_SECONDS, sceneSecondsChoices, scenesAt, videoDuration, videoProblems, FADE } from "@/lib/design/video";
import { muxMp4, sampleDurations, timeToSample, type EncodedSample } from "@/lib/design/mp4";
import {
  POST_MEDIA_LIMIT, addDesignToMedia, altTextFor, brandMarkFrom, designFileCount, designNotAdded, designProblems, emptySlide, initialsFor, noLongDashes, noRoomOnPost, siteFor,
  starterSlides, withSamples,
} from "@/lib/design/slides";
import { canvasImageUrl, loadImages } from "@/lib/design/images";
import { slideInfo } from "@/lib/design/render";
import { STYLE_LIST } from "@/lib/design/styles";
import { MAX_SLIDES, type Design, type Slide } from "@/lib/design/types";
import { IG_LIMITS } from "@/lib/integrations/instagram-parse";
import { contentSchema } from "@/lib/validation";

/** Text measures half its font size per character: enough to test wrapping without a canvas. */
function fakeCtx(): TextCtx {
  const ctx = {
    font: "",
    textAlign: "left" as CanvasTextAlign,
    textBaseline: "alphabetic" as CanvasTextBaseline,
    fillStyle: "#000" as string,
    shadowColor: "",
    shadowBlur: 0,
    measureText(text: string) {
      const size = Number(/(\d+)px/.exec(ctx.font)?.[1] ?? 10);
      return { width: text.length * size * 0.5 };
    },
    fillText() {},
    save() {},
    restore() {},
  };
  return ctx;
}
const mk = (s: number) => ({ base: `normal 700 ${s}px "Test"` });

const brand = { name: "Sunrise Bakery", initials: "SB", handle: "sunrise.bakery", site: "sunrisebakery.in", color: "" };
const slide = (kind: Slide["kind"], over: Partial<Slide> = {}): Slide => ({ ...emptySlide(kind), ...over });
const design = (slides: Slide[], over: Partial<Design> = {}): Design => ({ style: "notebook", mode: "carousel", size: "portrait", brand, slides, ...over });

describe("design text", () => {
  it("marks highlighted phrases whatever their case and punctuation", () => {
    const words = markWords("We build.\nWe automate.\nWe scale.", "scale");
    const marked = words.filter((w) => "w" in w && w.a).map((w) => ("w" in w ? w.w : ""));
    expect(marked).toEqual(["scale."]);
    expect(words.filter((w) => "br" in w)).toHaveLength(2);
    const multi = markWords("Turn piles of paperwork into instant insights", "Instant Insights, paperwork");
    expect(multi.filter((w) => "w" in w && w.a).map((w) => ("w" in w ? w.w : ""))).toEqual(["paperwork", "instant", "insights"]);
    expect(markWords("Odoo experience", "", true).map((w) => ("w" in w ? w.w : ""))).toEqual(["ODOO", "EXPERIENCE"]);
  });

  it("picks the largest size that fits and keeps the writer's own line breaks", () => {
    const ctx = fakeCtx();
    const b = fit(ctx, "Less paperwork.\nMore high-value work.", mk, 120, 60, 846, 4);
    expect(b.lines).toHaveLength(2);
    expect(Math.max(...b.lines.map((l) => l.width))).toBeLessThanOrEqual(846);
    expect(b.size).toBeLessThan(120);
    const big = fit(ctx, "Hi", mk, 120, 60, 846, 4);
    expect(big.size).toBe(120);
  });

  it("balances lines so the last word isn't left on its own", () => {
    const ctx = fakeCtx();
    const b = fit(ctx, "Build software that scales with you", mk, 112, 112, 900, 4);
    const last = b.lines[b.lines.length - 1]!;
    expect(last.tokens.length).toBeGreaterThan(1);
  });

  it("squeezes a stack to fit: gaps first, then flexible parts", () => {
    const parts: Part[] = [
      { h: 200, gap: 0, draw: () => {} },
      { h: 300, gap: 100, minGap: 40, minH: 200, draw: () => {} },
      { h: 300, gap: 100, minGap: 40, minH: 200, draw: () => {} },
    ];
    squeeze(parts, 900);
    expect(partsHeight(parts)).toBeLessThanOrEqual(900.001);
    expect(parts[1]!.gap).toBeCloseTo(50);
    expect(parts[1]!.h).toBe(300);
    squeeze(parts, 700);
    expect(partsHeight(parts)).toBeCloseTo(700);
    expect(parts[1]!.gap).toBe(40);
  });
});

describe("video timing", () => {
  it("shows one scene, then fades the next in over the end of the previous one", () => {
    expect(videoDuration(4, 3)).toBe(12);
    expect(scenesAt(0, 4, 3)).toEqual([{ index: 0, local: 0, alpha: 1 }]);
    const mid = scenesAt(3 - FADE / 2, 4, 3);
    expect(mid.map((s) => s.index)).toEqual([0, 1]);
    expect(mid[1]!.alpha).toBeCloseTo(0.5);
    expect(scenesAt(3.2, 4, 3).map((s) => s.index)).toEqual([1]);
    expect(scenesAt(12, 4, 3).map((s) => s.index)).toEqual([3]);
    expect(scenesAt(99, 4, 3).map((s) => s.index)).toEqual([3]);
  });

  it("won't make a video shorter than Instagram's minimum", () => {
    expect(MIN_VIDEO_SECONDS).toBe(IG_LIMITS.reelMinSeconds);
    expect(MIN_VIDEO_SECONDS).toBe(3);
    // One scene of 2 seconds: a reel the app would refuse to schedule.
    expect(videoProblems(1, 2)).toEqual(["Videos need to be at least 3 seconds long. Add a scene or make each scene longer."]);
    expect(videoProblems(1, 3)).toEqual([]);
    expect(videoProblems(2, 2)).toEqual([]);
  });

  it("offers no scene length that makes the video too short, but keeps the chosen one showing", () => {
    expect(sceneSecondsChoices(1, 3)).toEqual([3, 4, 5, 6]);
    expect(sceneSecondsChoices(2, 3)).toEqual([...SCENE_SECONDS]);
    // Scenes removed down to one while 2s was chosen: it stays visible, and saving explains the problem.
    expect(sceneSecondsChoices(1, 2)).toEqual([2, 3, 4, 5, 6]);
    for (let scenes = 1; scenes <= MAX_SLIDES; scenes++) {
      for (const chosen of SCENE_SECONDS) {
        for (const s of sceneSecondsChoices(scenes, chosen)) if (s !== chosen) expect(videoProblems(scenes, s)).toEqual([]);
      }
    }
  });
});

describe("putting a design on its post", () => {
  const ids = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => `${prefix}${i + 1}`);
  const uuids = (n: number) => Array.from({ length: n }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`);

  it("uses the app's own limit on files per post", () => {
    expect(POST_MEDIA_LIMIT).toBe(IG_LIMITS.carouselItems);
    expect(contentSchema.safeParse({ mediaAssetIds: uuids(POST_MEDIA_LIMIT) }).success).toBe(true);
    expect(contentSchema.safeParse({ mediaAssetIds: uuids(POST_MEDIA_LIMIT + 1) }).success).toBe(false);
  });

  it("adds every slide after the post's files when they fit", () => {
    // 4 photos + an 8-slide carousel used to lose its last 2 slides (usually the ending).
    const r = addDesignToMedia(ids("old", 4), ids("new", 8), false);
    expect(r).toEqual({ ok: true, ids: [...ids("old", 4), ...ids("new", 8)] });
    expect(addDesignToMedia(ids("old", 12), ids("new", 8), false)).toMatchObject({ ok: true, ids: expect.arrayContaining(ids("new", 8)) });
  });

  it("replaces the post's files when asked, and never lists a file twice", () => {
    expect(addDesignToMedia(ids("old", 18), ids("new", 8), true)).toEqual({ ok: true, ids: ids("new", 8) });
    expect(addDesignToMedia(["a", "b", "c"], ["b", "d"], false)).toEqual({ ok: true, ids: ["a", "c", "b", "d"] });
  });

  it("leaves the post's files alone when the design doesn't fit, and says why", () => {
    expect(addDesignToMedia(ids("old", 14), ids("new", 8), false)).toEqual({ ok: false, has: 14, adds: 8 });
    expect(addDesignToMedia(ids("old", 20), ["video"], false)).toEqual({ ok: false, has: 20, adds: 1 });
    expect(designNotAdded(14, 8, "photo")).toBe(
      "A post can have up to 20 photos or videos. This one has 14 and your design adds 8, so it wasn't added. It's in your media library (Designs folder): remove some files here, then pick it with Add your own.",
    );
    expect(designNotAdded(20, 1, "video")).toMatch(/This one has 20 and your video adds 1, so it wasn't added\. It's in your media library \(Videos folder\)/);
  });

  it("warns in the maker, before saving, when Add after them won't fit", () => {
    expect(designFileCount(design([slide("cover"), slide("list"), slide("cta")]))).toBe(3);
    expect(designFileCount(design([slide("cover"), slide("list")], { mode: "video" }))).toBe(1);
    expect(noRoomOnPost(12, 8, "photo")).toBeNull();
    expect(noRoomOnPost(14, 8, "photo")).toBe("A post can have up to 20 photos or videos. This one has 14 and your design adds 8. Use up to 6 slides, or choose Replace them.");
    expect(noRoomOnPost(19, 3, "photo")).toMatch(/Use 1 slide, or choose Replace them\.$/);
    expect(noRoomOnPost(20, 1, "video")).toBe("A post can have up to 20 photos or videos. This one has 20 and your video adds 1. Choose Replace them, or remove some files from the post first.");
  });
});

describe("library photos in the makers", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("loads them with CORS, from an address the plain thumbnails never use", async () => {
    // Thumbnails load /api/media/<id> without CORS; with S3/R2 the browser caches that redirect, and a
    // CORS load reusing it fails. The route reads only the id, so the query just keeps the two apart.
    const requests: { src: string; crossOrigin: string | null }[] = [];
    class FakeImage {
      crossOrigin: string | null = null;
      decoding = "";
      width = 10;
      height = 10;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(url: string) {
        requests.push({ src: url, crossOrigin: this.crossOrigin });
        queueMicrotask(() => this.onload?.());
      }
    }
    vi.stubGlobal("Image", FakeImage);
    const id = "3f1c2b9e-0000-4000-8000-000000000001";
    const images = await loadImages([id, id, ""]);
    expect(canvasImageUrl(id)).toBe(`/api/media/${id}?canvas=1`);
    expect(requests).toEqual([{ src: `/api/media/${id}?canvas=1`, crossOrigin: "anonymous" }]);
    expect([...images.keys()]).toEqual([id]);
  });

  it("says what to check when a photo can't be loaded", async () => {
    class BrokenImage {
      crossOrigin: string | null = null;
      decoding = "";
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_url: string) {
        queueMicrotask(() => this.onerror?.());
      }
    }
    vi.stubGlobal("Image", BrokenImage);
    await expect(loadImages(["3f1c2b9e-0000-4000-8000-000000000002"])).rejects.toThrow(/couldn't be loaded.*CORS settings/);
  });
});

describe("MP4 writer", () => {
  const avcC = Uint8Array.of(1, 0x64, 0, 0x28, 0xff, 0xe1, 0, 4, 0x67, 0x64, 0, 0x28, 1, 0, 4, 0x68, 0xee, 0x3c, 0x80);
  const samples: EncodedSample[] = [0, 1, 2, 3].map((i) => ({ data: new Uint8Array(10 + i).fill(i + 1), timestamp: Math.round((i * 1e6) / 30), key: i === 0 }));
  const boxes = (buf: Uint8Array, start = 0, end = buf.length) => {
    const out: { type: string; at: number; size: number }[] = [];
    const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    for (let o = start; o < end; ) {
      const size = dv.getUint32(o);
      out.push({ type: new TextDecoder().decode(buf.subarray(o + 4, o + 8)), at: o, size });
      o += size;
    }
    return out;
  };
  const find = (buf: Uint8Array, type: string) => {
    const s = new TextDecoder("latin1").decode(buf);
    return s.indexOf(type) - 4;
  };

  it("puts moov before mdat and points the chunk offset at the first frame", () => {
    const mp4 = muxMp4({ width: 1080, height: 1920, fps: 30, avcC, samples });
    expect(boxes(mp4).map((b) => b.type)).toEqual(["ftyp", "moov", "mdat"]);
    const dv = new DataView(mp4.buffer);
    const stco = find(mp4, "stco");
    const offset = dv.getUint32(stco + 16);
    expect(mp4[offset]).toBe(1);
    expect(mp4[offset + 10]).toBe(2);
    const stsz = find(mp4, "stsz");
    expect(dv.getUint32(stsz + 16)).toBe(4);
    expect([0, 1, 2, 3].map((i) => dv.getUint32(stsz + 20 + i * 4))).toEqual([10, 11, 12, 13]);
    const stss = find(mp4, "stss");
    expect(dv.getUint32(stss + 12)).toBe(1);
    expect(dv.getUint32(stss + 16)).toBe(1);
    expect(new TextDecoder("latin1").decode(mp4).includes("edts")).toBe(false);
  });

  it("refuses frames out of order and needs a key frame first", () => {
    expect(() => muxMp4({ width: 2, height: 2, fps: 30, avcC, samples: [samples[0]!, samples[2]!, samples[1]!] })).toThrow("REORDERED");
    expect(() => muxMp4({ width: 2, height: 2, fps: 30, avcC, samples: samples.slice(1) })).toThrow();
  });

  it("works out frame durations at a constant rate", () => {
    const d = sampleDurations([0, 33333, 66667, 100000], 30, 30000);
    expect(d).toEqual([1000, 1000, 1000, 1000]);
    expect(timeToSample(d)).toEqual([[4, 1000]]);
  });
});

describe("design details", () => {
  it("makes badge letters, a clean website and the brand mark", () => {
    expect(initialsFor("Rapdfly Private Limited")).toBe("RA");
    expect(initialsFor("Sunrise Bakery")).toBe("SB");
    expect(initialsFor("The Green Leaf Cafe")).toBe("GL");
    expect(siteFor("https://www.rapdfly.com/")).toBe("rapdfly.com");
    expect(brandMarkFrom({ businessName: "", workspaceName: "Sunrise Bakery", website: "http://sunrisebakery.in", colors: ["red", "#e8323b"], handle: "@sunrise.bakery" })).toEqual({
      name: "Sunrise Bakery",
      initials: "SB",
      handle: "sunrise.bakery",
      site: "sunrisebakery.in",
      color: "#e8323b",
    });
  });

  it("removes long dashes from written words", () => {
    expect(noLongDashes("Fresh bread — every morning")).toBe("Fresh bread, every morning");
    expect(noLongDashes("Sale – today only")).toBe("Sale, today only");
  });

  it("lists what stops a design being saved", () => {
    expect(designProblems(design([slide("cover", { title: "Hi" })], { mode: "carousel" }))).toEqual(["A carousel needs at least 2 slides."]);
    expect(designProblems(design([slide("cover"), slide("photo")]))).toEqual(["Slide 1 needs a headline.", "Slide 2 needs a photo."]);
    expect(designProblems(design([slide("cover", { title: "Hi" }), slide("list", { title: "Points" })]))).toEqual(["Slide 2 needs at least one point."]);
    expect(designProblems(design([slide("cover", { title: "Hi" })], { mode: "single" }))).toEqual([]);
  });

  it("fills empty slides with example words for the preview only", () => {
    const d = design(starterSlides("carousel"));
    const preview = withSamples(d);
    expect(preview.slides[0]!.title).toBeTruthy();
    expect(d.slides[0]!.title).toBe("");
  });

  it("describes the design for screen readers without long dashes", () => {
    const d = design([slide("cover", { title: "Fresh bread\nevery morning" }), slide("list", { title: "Why", items: [{ text: "Slow rise", detail: "" }, { text: "Stone-baked", detail: "" }] })]);
    const alt = altTextFor(d);
    expect(alt).toBe("2-slide carousel in the Notebook style. Slide 1: Fresh bread every morning. Slide 2: Why: Slow rise, Stone-baked.");
    expect(alt).not.toMatch(/[—–]/);
  });

  it("names each style in the alt text as the style picker does", () => {
    for (const s of STYLE_LIST) {
      expect(altTextFor(design([slide("cover", { title: "Hi" })], { style: s.id, mode: "single" }))).toBe(`Image in the ${s.name} style: Hi.`);
    }
  });

  it("numbers points across list slides only when the first headline promises that many", () => {
    const items = (n: number) => Array.from({ length: n }, (_, i) => ({ text: `Point ${i + 1}`, detail: "" }));
    const tips = design([slide("cover", { title: "5 tips for better bread" }), slide("list", { title: "A", items: items(3) }), slide("list", { title: "B", items: items(2) }), slide("cta", { title: "Bye" })]);
    expect(slideInfo(tips, 2).listStart).toBe(4);
    expect(slideInfo(tips, 1).itemWord).toBe("TIP");
    const separate = design([slide("cover", { title: "Our bakery" }), slide("list", { title: "A", items: items(3) }), slide("list", { title: "B", items: items(5) })]);
    expect(slideInfo(separate, 2).listStart).toBe(1);
  });

  it("shows the counter and Swipe on carousels, and the website on the last slide", () => {
    const d = design([slide("cover", { title: "A" }), slide("cta", { title: "B" })]);
    expect(slideInfo(d, 0)).toMatchObject({ counter: true, right: "swipe" });
    expect(slideInfo(d, 1)).toMatchObject({ counter: true, right: "site" });
    expect(slideInfo({ ...d, mode: "video" }, 0)).toMatchObject({ counter: false, right: "site" });
  });
});
