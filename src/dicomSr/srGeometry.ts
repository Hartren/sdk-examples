/**
 * Measurement geometry for the DICOM SR export mock.
 *
 * Geometry is explicit typed data, never derived from one coordinate form into another:
 *   srGeometry.kind "image"    2D image-pixel points [column, row] on the referenced image
 *   srGeometry.kind "patient"  3D points [x, y, z] in a Frame of Reference
 *   srGeometry.kind "reference" no shape, the image reference alone
 *   coordinates                legacy 3D patient-space tool handles, used only for SCOORD3D
 *
 * The inference source follows the API export: 2D SCOORD with SELECTED FROM the source image when the
 * measurement lies on one image, otherwise SCOORD3D when a Frame of Reference UID is known, otherwise
 * the image reference. SCOORD3D has no image child, so when the measurement also references an image,
 * that image is written beside it in the Measurement Group as Source of Measurement (CONTAINS).
 */

import { CT_IMAGE_STORAGE_SOP_CLASS, isValidDicomUid, type SrNode } from "./dicomWriter.ts";

export type ImagePixelPoint = readonly [column: number, row: number];
export type PatientPoint = readonly [x: number, y: number, z: number];

export type ImageGraphicType = "POINT" | "MULTIPOINT" | "POLYLINE" | "CIRCLE" | "ELLIPSE";
export type PatientGraphicType = "POINT" | "MULTIPOINT" | "POLYLINE" | "ELLIPSE" | "POLYGON" | "ELLIPSOID";

/** The `srGeometry` object as stored in a measurement's JSON. */
export type StoredGeometry =
  | {
      kind: "image";
      graphicType: ImageGraphicType;
      points: readonly ImagePixelPoint[];
      /** 2 when four POLYLINE points form two separate line segments (bidirectional). */
      segments?: 1 | 2;
      sopClassUid?: string;
      frameNumber?: number;
      offImage?: boolean;
    }
  | {
      kind: "patient";
      graphicType: PatientGraphicType;
      points: readonly PatientPoint[];
      segments?: 1 | 2;
      frameOfReferenceUid?: string;
      offImage?: boolean;
    }
  | {
      kind: "reference";
      sopClassUid?: string;
      frameNumber?: number;
      frameOfReferenceUid?: string;
      offImage?: boolean;
    };

export interface GeometryInput {
  type?: string;
  studyUid?: string;
  seriesUid?: string;
  sopUid?: string;
  frame?: number;
  /** Legacy 3D patient-space tool handles. */
  coordinates?: readonly PatientPoint[];
  srGeometry?: ParsedGeometry;
}

export interface GeometryMetadata {
  frameOfReferenceUid?: string;
  /** Referenced SOP Instance UID to its own Frame of Reference UID. */
  frameOfReferenceUids?: Record<string, string>;
}

interface Shape<P> {
  graphicType: string;
  points: readonly P[];
  segments: 1 | 2;
}

export interface ResolvedImage {
  sopClassUid: string;
  sopInstanceUid: string;
  frame?: number;
}

export type MeasurementSource =
  | { kind: "image2d"; shape: Shape<ImagePixelPoint>; image: ResolvedImage }
  | { kind: "patient3d"; shape: Shape<PatientPoint>; image: ResolvedImage | undefined; frameOfReferenceUid: string }
  | { kind: "imageOnly"; image: ResolvedImage }
  | { kind: "none" };

const SOURCE_OF_MEASUREMENT = ["121112", "DCM", "Source of Measurement"] as const;
const MAX_POINTS = 2000;

// SOP classes whose IOD has no Multi-frame module, so a Referenced Frame Number does not apply.
const validUid = (u: unknown): string | undefined => (typeof u === "string" && isValidDicomUid(u) ? u.trim() : undefined);

/** All points or none: dropping one bad point would change the shape. Each point has exactly `dims` finite numbers. */
function readPoints<D extends 2 | 3>(value: unknown, dims: D): number[][] | undefined {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_POINTS) return undefined;
  const out: number[][] = [];
  for (const p of value) {
    if (!Array.isArray(p) || p.length !== dims || !p.every((v) => typeof v === "number" && Number.isFinite(v))) return undefined;
    out.push(p as number[]);
  }
  return out;
}

const distance = (a: readonly number[], b: readonly number[]) => Math.hypot(...a.map((v, i) => v - b[i]));
const samePoint = (a: readonly number[], b: readonly number[]) => a.length === b.length && a.every((v, i) => v === b[i]);

/** PS3.3 C.18.6.1.2 (2D) and C.18.9.1.2 (3D). */
function isValidShape(type: string, p: readonly (readonly number[])[], dims: 2 | 3): boolean {
  if (dims === 2 && p.some((pt) => pt[0] < 0 || pt[1] < 0)) return false;
  switch (type) {
    case "POINT": return p.length === 1;
    case "MULTIPOINT": return p.length >= 1;
    case "POLYLINE": return p.length >= 2;
    case "CIRCLE": return dims === 2 && p.length === 2 && distance(p[0], p[1]) > 0;
    case "ELLIPSE": return p.length === 4 && distance(p[0], p[1]) > 0 && distance(p[2], p[3]) > 0;
    case "POLYGON": return dims === 3 && p.length >= 4 && samePoint(p[0], p[p.length - 1]);
    case "ELLIPSOID": return dims === 3 && p.length === 6;
    default: return false;
  }
}

function segmentsOf(g: { segments?: unknown }, type: string, count: number): 1 | 2 | undefined {
  if (g.segments === undefined || g.segments === 1) return 1;
  return g.segments === 2 && type === "POLYLINE" && count === 4 ? 2 : undefined;
}

/** A stored `srGeometry` after validation. `shape` is null when the stored shape is unusable. */
export type ParsedGeometry =
  | { kind: "image"; shape: Shape<ImagePixelPoint> | null; sopClassUid?: string; frameNumber?: number; frameOfReferenceUid?: string; offImage: boolean }
  | { kind: "patient"; shape: Shape<PatientPoint> | null; sopClassUid?: string; frameOfReferenceUid?: string; offImage: boolean }
  | { kind: "reference"; sopClassUid?: string; frameNumber?: number; frameOfReferenceUid?: string; offImage: boolean };

/** Reads a stored `srGeometry`; an unknown kind is ignored. An unusable shape leaves the kind in place. */
export function readStoredGeometry(value: unknown): ParsedGeometry | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const g = value as Record<string, unknown>;
  const offImage = g.offImage === true;
  const sopClassUid = validUid(g.sopClassUid);
  const frameOfReferenceUid = validUid(g.frameOfReferenceUid);
  const framePresent = g.frameNumber !== undefined && g.frameNumber !== null;
  const frameValid = typeof g.frameNumber === "number" && Number.isInteger(g.frameNumber) && g.frameNumber > 0;
  const frameNumber = frameValid ? (g.frameNumber as number) : undefined;
  if (g.kind === "reference") return { kind: "reference", sopClassUid, frameNumber, frameOfReferenceUid, offImage };
  if (g.kind !== "image" && g.kind !== "patient") return undefined;
  const dims = g.kind === "image" ? 2 : 3;
  const points = readPoints(g.points, dims);
  const type = typeof g.graphicType === "string" ? g.graphicType : undefined;
  const segments = type ? segmentsOf(g, type, points?.length ?? 0) : undefined;
  const usable = !!points && !!type && !!segments && !(framePresent && !frameValid) && isValidShape(type, points, dims);
  if (g.kind === "image") {
    return {
      kind: "image",
      shape: usable ? { graphicType: type!, points: points as unknown as ImagePixelPoint[], segments: segments! } : null,
      sopClassUid, frameNumber, frameOfReferenceUid, offImage,
    };
  }
  return {
    kind: "patient",
    shape: usable ? { graphicType: type!, points: points as unknown as PatientPoint[], segments: segments! } : null,
    sopClassUid, frameOfReferenceUid, offImage,
  };
}

/** Legacy 3D patient-space handles: exactly three finite numbers per point. */
export function readLegacyCoordinates(value: unknown): PatientPoint[] | undefined {
  return readPoints(value, 3) as PatientPoint[] | undefined;
}

/** Shape of legacy patient-space handles; null when the handles alone do not describe the shape. */
function legacyShape(type: string | undefined, p: readonly PatientPoint[] | undefined): Shape<PatientPoint> | null {
  if (!p || p.length === 0) return null;
  switch ((type ?? "").toLowerCase()) {
    case "ellipticalroi":
      if (p.length !== 4 || !isValidShape("ELLIPSE", p, 3)) return null;
      return { graphicType: "ELLIPSE", points: distance(p[0], p[1]) >= distance(p[2], p[3]) ? p : [p[2], p[3], p[0], p[1]], segments: 1 };
    case "rectangleroi":
    case "srrectangleroi":
      return p.length === 4 ? { graphicType: "POLYGON", points: [p[0], p[1], p[3], p[2], p[0]], segments: 1 } : null;
    case "bidirectional":
    case "segmentbidirectional":
    case "cobbangle":
      return p.length === 4 ? { graphicType: "POLYLINE", points: p, segments: 2 } : null;
    case "circleroi":
    case "planarfreehandroi":
    case "freehandroi":
    case "splineroi":
    case "livewirecontour":
      return null;
    default:
      return { graphicType: p.length === 1 ? "POINT" : "POLYLINE", points: p, segments: 1 };
  }
}

/** The referenced image. The mock knows the CT Image Storage SOP class of its synthetic samples; a stored `srGeometry.sopClassUid` wins. */
export function resolveImage(m: GeometryInput): ResolvedImage | undefined {
  const sop = validUid(m.sopUid);
  if (!sop || m.srGeometry?.offImage) return undefined;
  const frame = m.frame && m.frame > 0 ? m.frame : undefined;
  return { sopClassUid: m.srGeometry?.sopClassUid ?? CT_IMAGE_STORAGE_SOP_CLASS, sopInstanceUid: sop, frame };
}

function lookupFor(map: Record<string, string> | undefined, sop: string | undefined): string | undefined {
  return map && sop ? validUid(map[sop.trim()]) : undefined;
}

export function resolveSource(m: GeometryInput, image: ResolvedImage | undefined, meta: GeometryMetadata): MeasurementSource {
  const g = m.srGeometry;
  if (g?.kind === "image" && g.shape && image) return { kind: "image2d", shape: g.shape, image };
  let forUid: string | undefined;
  let shape3d: Shape<PatientPoint> | null;
  if (g) {
    forUid = g.frameOfReferenceUid ?? lookupFor(meta.frameOfReferenceUids, m.sopUid);
    shape3d = g.kind === "patient" ? g.shape : g.kind === "image" ? legacyShape(m.type, m.coordinates) : null;
  } else {
    forUid = meta.frameOfReferenceUids ? lookupFor(meta.frameOfReferenceUids, m.sopUid) : validUid(meta.frameOfReferenceUid);
    shape3d = legacyShape(m.type, m.coordinates);
  }
  if (shape3d && forUid) return { kind: "patient3d", shape: shape3d, image, frameOfReferenceUid: forUid };
  return image ? { kind: "imageOnly", image } : { kind: "none" };
}

function shapesOf<P>(shape: Shape<P>): Shape<P>[] {
  if (shape.segments === 2) {
    return [
      { graphicType: "POLYLINE", points: shape.points.slice(0, 2), segments: 1 },
      { graphicType: "POLYLINE", points: shape.points.slice(2, 4), segments: 1 },
    ];
  }
  return [shape];
}

const imageNode = (rel: string, img: ResolvedImage, concept?: typeof SOURCE_OF_MEASUREMENT): SrNode => ({
  kind: "image", rel, sopClassUid: img.sopClassUid, sopInstanceUid: img.sopInstanceUid, frame: img.frame, ...(concept ? { concept } : {}),
});

function sourceItem(source: MeasurementSource, index: number, rel: string): SrNode[] {
  switch (source.kind) {
    case "image2d": {
      const s = shapesOf(source.shape)[index];
      return [{ kind: "scoord", rel, graphicType: s.graphicType, points: s.points, children: [imageNode("SELECTED FROM", source.image)] }];
    }
    case "patient3d": {
      const s = shapesOf(source.shape)[index];
      return [{ kind: "scoord3d", rel, graphicType: s.graphicType, points: s.points, frameOfReferenceUid: source.frameOfReferenceUid }];
    }
    case "imageOnly":
      return [imageNode(rel, source.image)];
    case "none":
      return [];
  }
}

const shapeCount = (source: MeasurementSource) =>
  source.kind === "none" ? 0 : source.kind === "imageOnly" ? 1 : source.shape.segments === 2 ? 2 : 1;

/**
 * Adds the measurement's TID 320 inference source(s) to a Measurement Group.
 * `attach` receives the INFERRED FROM items for a numeric measurement and puts them under its NUM.
 */
export function addMeasurementSources(
  group: SrNode[],
  source: MeasurementSource,
  numeric: { attach: (inferred: SrNode[]) => void } | { label: SrNode },
): void {
  // SCOORD3D has no image child, so the image reference sits beside it in the group.
  if (source.kind === "patient3d" && source.image) group.push(imageNode("CONTAINS", source.image, SOURCE_OF_MEASUREMENT));
  const count = shapeCount(source);
  if ("label" in numeric) {
    for (let i = 0; i < count; i++) {
      const [item] = sourceItem(source, i, "CONTAINS");
      group.push({ ...item, concept: SOURCE_OF_MEASUREMENT });
    }
    group.push(numeric.label);
    return;
  }
  const inferred: SrNode[] = [];
  for (let i = 0; i < count; i++) inferred.push(...sourceItem(source, i, "INFERRED FROM"));
  numeric.attach(inferred);
}
