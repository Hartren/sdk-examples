/**
 * Pixel-level procedural rendering of synthetic radiology slices into ImageData.
 * Intensities are computed in a Hounsfield-like scale for CT and arbitrary signal units for MR/XR,
 * then mapped through window/level to grayscale.
 */
import { LESIONS, lesionScale, type ScanKind } from "./scanModel.ts";

export const IMAGE_SIZE = 512;

function hash(x: number, y: number, s: number): number {
  let h = (x * 374761393 + y * 668265263 + s * 2246822519) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return ((h >>> 0) / 4294967295) * 2 - 1;
}

/** Smooth value noise in [-1, 1]. */
function noise(x: number, y: number, s: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const a = hash(xi, yi, s);
  const b = hash(xi + 1, yi, s);
  const c = hash(xi, yi + 1, s);
  const d = hash(xi + 1, yi + 1, s);
  return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
}

function fbm(x: number, y: number, s: number): number {
  return noise(x, y, s) * 0.6 + noise(x * 2.1, y * 2.1, s + 7) * 0.3 + noise(x * 4.3, y * 4.3, s + 13) * 0.1;
}

const ellipse = (x: number, y: number, cx: number, cy: number, rx: number, ry: number) =>
  ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2;

function chestCt(x: number, y: number, slice: number): number {
  const body = ellipse(x, y, 0.5, 0.5, 0.44, 0.38);
  if (body > 1.04) return -1000; // air
  if (body > 0.9) return 60 + fbm(x * 30, y * 30, 1) * 30; // subcutaneous fat / skin
  if (body > 0.84) {
    // Rib cage: bone arcs interrupted by intercostal muscle.
    const ang = Math.atan2(y - 0.5, x - 0.5);
    const rib = Math.cos(ang * 11 + slice * 0.35);
    return rib > 0.35 ? 700 + rib * 300 : 45;
  }

  // Lungs: patient's right lung is on image left.
  const wobble = fbm(x * 6, y * 6, slice) * 0.03;
  const lungR = ellipse(x, y, 0.33, 0.5, 0.15 + slice * 0.001, 0.27) + wobble;
  const lungL = ellipse(x, y, 0.67, 0.5, 0.14, 0.26) + wobble;
  const inLungR = lungR < 1 && !(x > 0.43 && y > 0.36 && y < 0.66);
  const inLungL = lungL < 1 && !(x < 0.57 && y > 0.38 && y < 0.68);

  let v: number;
  if (inLungR || inLungL) {
    v = -880 + fbm(x * 18, y * 18, slice) * 40;
    // Bronchovascular markings radiate from the hilum.
    const hx = inLungR ? 0.43 : 0.57;
    const dx = x - hx;
    const dy = y - 0.52;
    const dist = Math.hypot(dx, dy);
    const ang = Math.atan2(dy, dx);
    const vessel = Math.abs(Math.sin(ang * 7 + dist * 25 + slice * 0.2));
    if (vessel > 0.93 && dist > 0.02) v += 380 * (1 - dist * 2.2 > 0 ? 1 - dist * 2.2 : 0.1);
    if (ellipse(x, y, hx, 0.52, 0.025, 0.035) < 1) v = -200; // hilum / main bronchus
    // Synthetic pulmonary nodule.
    const scale = lesionScale("chest-ct", slice);
    if (scale > 0) {
      const l = LESIONS["chest-ct"];
      if (Math.hypot(x - l.x, y - l.y) < l.r * scale) v = 40 + fbm(x * 50, y * 50, 3) * 15;
    }
  } else {
    v = 40 + fbm(x * 20, y * 20, 2) * 8; // mediastinal soft tissue
    if (ellipse(x, y, 0.455, 0.43, 0.035, 0.035) < 1) v = 45; // ascending aorta
    if (ellipse(x, y, 0.55, 0.66, 0.028, 0.028) < 1) v = 45; // descending aorta
    if (y > 0.34 && ellipse(x, y, 0.5, 0.56, 0.1, 0.17) < 1) v = 42; // heart
    if (ellipse(x, y, 0.5, 0.4, 0.018, 0.022) < 1 && slice < 12) v = -950; // trachea
  }

  // Vertebral body and spinal canal (posterior = bottom of image).
  if (ellipse(x, y, 0.5, 0.8, 0.05, 0.045) < 1) {
    v = ellipse(x, y, 0.5, 0.8, 0.05, 0.045) > 0.7 ? 900 : 250;
    if (ellipse(x, y, 0.5, 0.765, 0.015, 0.012) < 1) v = 30;
  }
  if (ellipse(x, y, 0.5, 0.875, 0.03, 0.025) < 1) v = 850; // spinous process
  // Sternum (anterior = top).
  if (ellipse(x, y, 0.5, 0.135, 0.035, 0.014) < 1) v = 600;
  return v;
}

function brainMri(x: number, y: number, slice: number): number {
  const head = ellipse(x, y, 0.5, 0.52, 0.36, 0.43);
  if (head > 1.06) return 0;
  if (head > 0.97) return 520 + fbm(x * 25, y * 25, 4) * 60; // scalp
  if (head > 0.88) return 70; // skull (signal void)
  if (head > 0.84) return 300; // CSF rim

  const brain = ellipse(x, y, 0.5, 0.51, 0.31, 0.38);
  if (brain > 1) return 260;

  // Cortical ribbon with gyri.
  const ang = Math.atan2(y - 0.51, x - 0.5);
  const gyri = Math.sin(ang * 14 + fbm(x * 4, y * 4, 5) * 3) * 0.035;
  let v = 520 + fbm(x * 12, y * 12, slice) * 25; // white matter
  if (brain > 0.72 + gyri) v = 680 + fbm(x * 20, y * 20, 6) * 30; // cortex

  // Lateral ventricles (butterfly), shrinking toward the vertex.
  const ventScale = slice < 6 || slice > 19 ? 0.45 : 1;
  const vr = ellipse(x, y, 0.455, 0.52, 0.035 * ventScale, 0.12 * ventScale);
  const vl = ellipse(x, y, 0.545, 0.52, 0.035 * ventScale, 0.12 * ventScale);
  if ((vr < 1 && x < 0.49) || (vl < 1 && x > 0.51)) v = 900;
  if (Math.abs(x - 0.5) < 0.012 && y > 0.36 && y < 0.47) v = 470; // interhemispheric fissure

  // Basal ganglia.
  if (slice >= 9 && slice <= 16) {
    if (ellipse(x, y, 0.42, 0.52, 0.03, 0.06) < 1 || ellipse(x, y, 0.58, 0.52, 0.03, 0.06) < 1) v = 600;
  }
  if (slice > 18 && ellipse(x, y, 0.5, 0.68, 0.1, 0.08) < 1) {
    v = 560 + Math.sin(y * 160) * 40; // cerebellum folia
  }

  const scale = lesionScale("brain-mri", slice);
  if (scale > 0) {
    const l = LESIONS["brain-mri"];
    const d = Math.hypot(x - l.x, y - l.y) / (l.r * scale);
    if (d < 1) v = 860 - d * 60;
    else if (d < 1.8) v = 740 - (d - 1) * 120; // surrounding oedema
  }
  return v;
}

function chestXr(x: number, y: number): number {
  let v = 820; // background
  const thorax = x > 0.1 && x < 0.9 && y > 0.05;
  if (!thorax) return 880;
  v = 560;
  const lungR = ellipse(x, y, 0.34, 0.5, 0.17, 0.36);
  const lungL = ellipse(x, y, 0.66, 0.5, 0.16, 0.36);
  const heart = x > 0.4 && x < 0.66 && y > 0.46 && ((x - 0.53) / 0.14) ** 2 + ((y - 0.66) / 0.24) ** 2 < 1;
  const inLung = (lungR < 1 || lungL < 1) && !heart;
  if (inLung) {
    v = 170 + fbm(x * 10, y * 10, 8) * 25;
    const hx = lungR < 1 ? 0.44 : 0.56;
    const ang = Math.atan2(y - 0.52, x - hx);
    const dist = Math.hypot(x - hx, y - 0.52);
    if (Math.abs(Math.sin(ang * 9 + dist * 18)) > 0.94) v += 110;
    const scale = lesionScale("chest-xr", 1);
    const l = LESIONS["chest-xr"];
    const d = Math.hypot(x - l.x, y - l.y) / (l.r * scale);
    if (d < 1) v += 230 * (1 - d * 0.5);
  } else if (heart) {
    v = 600;
  }
  // Ribs: posterior ribs roughly horizontal, anterior ribs slope down.
  for (let i = 0; i < 9; i++) {
    const base = 0.16 + i * 0.075;
    const curve = base + 0.12 * ((x - 0.5) * 2) ** 2 * (lungR < 1 || lungL < 1 ? 1 : 0.3);
    if (Math.abs(y - curve) < 0.009 && (lungR < 1.4 || lungL < 1.4)) v += inLung ? 120 : 60;
    const ant = base + 0.05 + (0.5 - Math.abs(x - 0.5)) * 0.35;
    if (Math.abs(y - ant) < 0.007 && (lungR < 1.2 || lungL < 1.2) && i < 6) v += inLung ? 80 : 30;
  }
  // Clavicles.
  if (Math.abs(y - (0.17 + Math.abs(x - 0.5) * 0.12)) < 0.012 && x > 0.16 && x < 0.84 && Math.abs(x - 0.5) > 0.03) v += 260;
  // Mediastinum / spine column.
  if (Math.abs(x - 0.5) < 0.035 && y < 0.5) v = 620;
  if (Math.abs(x - 0.5) < 0.012 && y > 0.08 && y < 0.3) v = 120; // trachea air column
  // Diaphragm domes.
  const dia = 0.82 + 0.05 * Math.cos((x - 0.5) * 9);
  if (y > dia && (lungR < 1.3 || lungL < 1.3)) v = 640;
  // Side marker area kept clear.
  return v;
}

export interface RenderOptions {
  readonly window: number;
  readonly level: number;
  readonly invert?: boolean;
}

/** Render a slice into RGBA pixels. */
export function renderSlice(kind: ScanKind, slice: number, opts: RenderOptions): Uint8ClampedArray {
  const n = IMAGE_SIZE;
  const out = new Uint8ClampedArray(n * n * 4);
  const lo = opts.level - opts.window / 2;
  const w = Math.max(1, opts.window);
  let i = 0;
  for (let py = 0; py < n; py++) {
    const y = (py + 0.5) / n;
    for (let px = 0; px < n; px++) {
      const x = (px + 0.5) / n;
      let raw: number;
      if (kind === "chest-ct") raw = chestCt(x, y, slice);
      else if (kind === "brain-mri") raw = brainMri(x, y, slice);
      else raw = chestXr(x, y);
      let g = ((raw - lo) / w) * 255;
      if (kind !== "chest-ct") {
        // Add fine acquisition noise for MR/XR texture.
        g += hash(px, py, slice) * 5;
      }
      if (opts.invert) g = 255 - g;
      const gv = g < 0 ? 0 : g > 255 ? 255 : g;
      out[i++] = gv;
      out[i++] = gv;
      out[i++] = gv;
      out[i++] = 255;
    }
  }
  return out;
}
