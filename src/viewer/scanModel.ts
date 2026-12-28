/**
 * Synthetic scan model shared by the canvas mini-viewer and the reporting widget.
 * Everything here is procedurally generated: no patient data, no DICOM files.
 */

export type ScanKind = "chest-ct" | "brain-mri" | "chest-xr";

export interface ScanInfo {
  readonly kind: ScanKind;
  readonly templateId: string;
  readonly title: string;
  readonly modality: string;
  readonly description: string;
  readonly bodyPart: string;
  readonly studyInstanceUid: string;
  readonly seriesInstanceUid: string;
  readonly slices: number;
  /** Physical field of view across the 512 px image, in millimetres. */
  readonly fovMm: number;
  readonly defaultWindow: number;
  readonly defaultLevel: number;
  readonly windowLabel: string;
}

export const SCANS: Record<ScanKind, ScanInfo> = {
  "chest-ct": {
    kind: "chest-ct",
    templateId: "chest-ct",
    title: "Chest CT",
    modality: "CT",
    description: "CT CHEST WITHOUT CONTRAST",
    bodyPart: "CHEST",
    studyInstanceUid: "2.25.10000000000000000000000000000001",
    seriesInstanceUid: "2.25.10000000000000000000000000000002",
    slices: 24,
    fovMm: 360,
    defaultWindow: 1100,
    defaultLevel: -500,
    windowLabel: "HU",
  },
  "brain-mri": {
    kind: "brain-mri",
    templateId: "brain-mri",
    title: "Brain MRI",
    modality: "MR",
    description: "MRI BRAIN WITHOUT CONTRAST",
    bodyPart: "BRAIN",
    studyInstanceUid: "2.25.10000000000000000000000000000011",
    seriesInstanceUid: "2.25.10000000000000000000000000000012",
    slices: 24,
    fovMm: 240,
    defaultWindow: 900,
    defaultLevel: 450,
    windowLabel: "",
  },
  "chest-xr": {
    kind: "chest-xr",
    templateId: "chest-xr",
    title: "Chest X-Ray",
    modality: "CR",
    description: "CHEST PA",
    bodyPart: "CHEST",
    studyInstanceUid: "2.25.10000000000000000000000000000021",
    seriesInstanceUid: "2.25.10000000000000000000000000000022",
    slices: 1,
    fovMm: 380,
    defaultWindow: 1000,
    defaultLevel: 500,
    windowLabel: "",
  },
};

export const SCAN_KINDS: readonly ScanKind[] = ["chest-ct", "brain-mri", "chest-xr"];

export function isScanKind(value: string): value is ScanKind {
  return (SCAN_KINDS as readonly string[]).includes(value);
}

/** A point on the image in normalized coordinates (0..1 across the square image). */
export interface NormPoint {
  readonly x: number;
  readonly y: number;
}

export interface Lesion {
  readonly x: number;
  readonly y: number;
  /** Radius in normalized units. */
  readonly r: number;
  readonly firstSlice: number;
  readonly lastSlice: number;
  readonly peakSlice: number;
  readonly region: string;
  readonly noun: string;
}

/** Synthetic target lesion per scan, used so the demo always has something to measure. */
export const LESIONS: Record<ScanKind, Lesion> = {
  "chest-ct": {
    x: 0.33,
    y: 0.36,
    r: 0.028,
    firstSlice: 8,
    lastSlice: 16,
    peakSlice: 12,
    region: "right upper lobe",
    noun: "pulmonary nodule",
  },
  "brain-mri": {
    x: 0.63,
    y: 0.3,
    r: 0.045,
    firstSlice: 9,
    lastSlice: 17,
    peakSlice: 13,
    region: "left frontal lobe",
    noun: "T2 hyperintense lesion",
  },
  "chest-xr": {
    x: 0.35,
    y: 0.36,
    r: 0.03,
    firstSlice: 1,
    lastSlice: 1,
    peakSlice: 1,
    region: "right upper lung",
    noun: "rounded opacity",
  },
};

/** Relative size of the synthetic lesion on a slice (0 = not visible). */
export function lesionScale(kind: ScanKind, slice: number): number {
  const l = LESIONS[kind];
  if (slice < l.firstSlice || slice > l.lastSlice) return 0;
  const span = Math.max(1, Math.max(l.peakSlice - l.firstSlice, l.lastSlice - l.peakSlice));
  const d = Math.abs(slice - l.peakSlice) / span;
  return Math.max(0.25, Math.sqrt(Math.max(0, 1 - d * d)));
}

/**
 * Anatomical region for a normalized point. Radiology orientation: the patient's right is on the
 * viewer's left.
 */
export function regionFor(kind: ScanKind, p: NormPoint): string {
  const { x, y } = p;
  if (kind === "brain-mri") {
    const dx = x - 0.5;
    const dy = y - 0.52;
    if (Math.hypot(dx / 0.34, dy / 0.4) > 1) return "extracranial soft tissues";
    const side = x < 0.5 ? "right" : "left";
    if (Math.abs(dx) < 0.05 && y > 0.38 && y < 0.68) return "midline / corpus callosum";
    if (y < 0.45) return side + " frontal lobe";
    if (y < 0.62) return side + " parietal lobe";
    if (y < 0.78) return side + " occipital lobe";
    return "posterior fossa";
  }
  const inBody =
    kind === "chest-ct"
      ? Math.hypot((x - 0.5) / 0.44, (y - 0.5) / 0.38) <= 1
      : x > 0.08 && x < 0.92 && y > 0.06 && y < 0.95;
  if (!inBody) return "outside the body";
  if (kind === "chest-ct" && Math.abs(x - 0.5) < 0.085 && y > 0.3 && y < 0.72) return "mediastinum";
  if (kind === "chest-xr" && x > 0.4 && x < 0.64 && y > 0.45 && y < 0.85) return "cardiac silhouette";
  const side = x < 0.5 ? "right" : "left";
  const zone = y < 0.42 ? "upper" : y < 0.62 ? "middle" : "lower";
  if (kind === "chest-xr") return side + " " + zone + " lung";
  return side + " " + zone + " lobe";
}

export function distanceMm(kind: ScanKind, a: NormPoint, b: NormPoint): number {
  const fov = SCANS[kind].fovMm;
  return Math.hypot((a.x - b.x) * fov, (a.y - b.y) * fov);
}

export function formatMm(mm: number): string {
  return mm.toFixed(1) + " mm";
}

export function sliceLabel(kind: ScanKind, slice: number): string {
  return kind === "chest-xr" ? "PA view" : "slice " + slice;
}
