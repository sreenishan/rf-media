/**
 * A minimal MP4 writer for one H.264 video track, made for the Video maker: the browser encodes
 * frames with WebCodecs and this wraps them in a file Instagram and Facebook accept (moov before
 * mdat, no edit lists, constant frame rate). Pure TypeScript, so it runs in tests too.
 */

export type EncodedSample = {
  /** One access unit in length-prefixed ("avc") form, as WebCodecs outputs it. */
  data: Uint8Array;
  /** Presentation time in microseconds. */
  timestamp: number;
  key: boolean;
};

export type Mp4Options = {
  width: number;
  height: number;
  fps: number;
  /** The AVCDecoderConfigurationRecord (WebCodecs `decoderConfig.description`). */
  avcC: Uint8Array;
  samples: EncodedSample[];
};

const enc = new TextEncoder();
const ascii = (s: string) => enc.encode(s);

function u8(v: number) {
  return Uint8Array.of(v & 0xff);
}
function u16(v: number) {
  return Uint8Array.of((v >>> 8) & 0xff, v & 0xff);
}
function u24(v: number) {
  return Uint8Array.of((v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff);
}
function u32(v: number) {
  return Uint8Array.of((v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff);
}
function zeros(n: number) {
  return new Uint8Array(n);
}

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

function box(type: string, ...payload: Uint8Array[]): Uint8Array {
  const body = concat(payload);
  return concat([u32(8 + body.length), ascii(type), body]);
}

function fullBox(type: string, version: number, flags: number, ...payload: Uint8Array[]): Uint8Array {
  return box(type, u8(version), u24(flags), ...payload);
}

const MATRIX = [0x00010000, 0, 0, 0, 0x00010000, 0, 0, 0, 0x40000000];
const matrix = () => concat(MATRIX.map(u32));
const MOVIE_TIMESCALE = 1000;

/** Sample durations in the media timescale, from presentation times (the last one repeats the frame duration). */
export function sampleDurations(timestamps: number[], fps: number, timescale: number): number[] {
  const frame = Math.round(timescale / fps);
  return timestamps.map((t, i) => {
    if (i === timestamps.length - 1) return frame;
    const d = Math.round(((timestamps[i + 1]! - t) * timescale) / 1e6);
    return d > 0 ? d : frame;
  });
}

/** Run-length encodes durations for the stts box. */
export function timeToSample(durations: number[]): [count: number, delta: number][] {
  const runs: [number, number][] = [];
  for (const d of durations) {
    const last = runs[runs.length - 1];
    if (last && last[1] === d) last[0]++;
    else runs.push([1, d]);
  }
  return runs;
}

export function muxMp4(o: Mp4Options): Uint8Array {
  const { samples } = o;
  if (!samples.length) throw new Error("No video frames to save.");
  for (let i = 1; i < samples.length; i++) {
    // Frames must arrive in presentation order: a reordering encoder (B-frames) needs composition offsets.
    if (samples[i]!.timestamp <= samples[i - 1]!.timestamp) throw new Error("REORDERED");
  }
  if (!samples[0]!.key) throw new Error("The video must start with a key frame.");
  const timescale = Math.round(o.fps * 1000);
  const durations = sampleDurations(samples.map((s) => s.timestamp), o.fps, timescale);
  const mediaDuration = durations.reduce((a, b) => a + b, 0);
  const movieDuration = Math.round((mediaDuration * MOVIE_TIMESCALE) / timescale);
  const dataSize = samples.reduce((s, x) => s + x.data.length, 0);
  if (dataSize > 0xffffffff - 64) throw new Error("This video is too large to save.");

  const ftyp = box("ftyp", ascii("isom"), u32(0x200), ascii("isom"), ascii("iso2"), ascii("avc1"), ascii("mp41"));

  const moov = (chunkOffset: number) => {
    const mvhd = fullBox("mvhd", 0, 0, u32(0), u32(0), u32(MOVIE_TIMESCALE), u32(movieDuration), u32(0x00010000), u16(0x0100), zeros(10), matrix(), zeros(24), u32(2));
    const tkhd = fullBox("tkhd", 0, 3, u32(0), u32(0), u32(1), u32(0), u32(movieDuration), zeros(8), u16(0), u16(0), u16(0), u16(0), matrix(), u32(o.width * 0x10000), u32(o.height * 0x10000));
    const mdhd = fullBox("mdhd", 0, 0, u32(0), u32(0), u32(timescale), u32(mediaDuration), u16(0x55c4), u16(0));
    const hdlr = fullBox("hdlr", 0, 0, u32(0), ascii("vide"), zeros(12), ascii("VideoHandler\0"));
    const vmhd = fullBox("vmhd", 0, 1, u16(0), zeros(6));
    const dinf = box("dinf", fullBox("dref", 0, 0, u32(1), fullBox("url ", 0, 1)));
    const avc1 = box(
      "avc1",
      zeros(6),
      u16(1),
      zeros(16),
      u16(o.width),
      u16(o.height),
      u32(0x00480000),
      u32(0x00480000),
      u32(0),
      u16(1),
      zeros(32),
      u16(0x0018),
      u16(0xffff),
      box("avcC", o.avcC),
      box("pasp", u32(1), u32(1)),
    );
    const stsd = fullBox("stsd", 0, 0, u32(1), avc1);
    const runs = timeToSample(durations);
    const stts = fullBox("stts", 0, 0, u32(runs.length), ...runs.flatMap(([c, d]) => [u32(c), u32(d)]));
    const keys = samples.flatMap((s, i) => (s.key ? [i + 1] : []));
    const stss = fullBox("stss", 0, 0, u32(keys.length), ...keys.map(u32));
    const stsc = fullBox("stsc", 0, 0, u32(1), u32(1), u32(samples.length), u32(1));
    const stsz = fullBox("stsz", 0, 0, u32(0), u32(samples.length), ...samples.map((s) => u32(s.data.length)));
    const stco = fullBox("stco", 0, 0, u32(1), u32(chunkOffset));
    const stbl = box("stbl", stsd, stts, stss, stsc, stsz, stco);
    const minf = box("minf", vmhd, dinf, stbl);
    const mdia = box("mdia", mdhd, hdlr, minf);
    const trak = box("trak", tkhd, mdia);
    return box("moov", mvhd, trak);
  };

  // moov comes first ("fast start") so the video can play while it downloads; its size doesn't
  // depend on the offset value, so build it once to measure and again with the real offset.
  const moovSize = moov(0).length;
  const offset = ftyp.length + moovSize + 8;
  const mdatHeader = concat([u32(8 + dataSize), ascii("mdat")]);
  return concat([ftyp, moov(offset), mdatHeader, ...samples.map((s) => s.data)]);
}
