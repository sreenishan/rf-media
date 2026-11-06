/** Tiny SVG chart helpers for the marketing mock-ups (pure). */

export type Pt = [number, number];

export function points(values: number[], w: number, h: number, max: number, padTop = 8): Pt[] {
  return values.map((v, i) => [(i / (values.length - 1)) * w, padTop + (h - padTop) * (1 - v / max)]);
}

/** Smooth line through the points (Catmull-Rom converted to cubic Béziers). */
export function smoothPath(pts: Pt[]): string {
  if (pts.length < 2) return "";
  let d = `M${pts[0]![0].toFixed(1)},${pts[0]![1].toFixed(1)}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] ?? pts[i]!;
    const p1 = pts[i]!;
    const p2 = pts[i + 1]!;
    const p3 = pts[i + 2] ?? p2;
    const c1: Pt = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2: Pt = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += ` C${c1[0].toFixed(1)},${c1[1].toFixed(1)} ${c2[0].toFixed(1)},${c2[1].toFixed(1)} ${p2[0].toFixed(1)},${p2[1].toFixed(1)}`;
  }
  return d;
}

/** The same line closed down to the baseline, for a gradient fill. */
export function areaPath(pts: Pt[], h: number): string {
  const last = pts[pts.length - 1]!;
  return `${smoothPath(pts)} L${last[0].toFixed(1)},${h} L${pts[0]![0].toFixed(1)},${h} Z`;
}
