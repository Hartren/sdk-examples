/**
 * Viewer adapter behind the canvas mini-viewer.
 *
 * It implements the @hartren/reporting ViewerAdapter contract (study context, current image,
 * measurement list + subscriptions, focusMeasurement) and adds demo events that a real viewer
 * integration would raise: measurementCreated and findingPinned.
 */
import {
  MockViewerAdapter,
  type ImageRef,
  type StudyContext,
  type ViewerMeasurement,
} from "../../viewer-adapter-mock/src/mockViewerAdapter.ts";
import {
  LESIONS,
  SCANS,
  distanceMm,
  formatMm,
  regionFor,
  type NormPoint,
  type ScanKind,
} from "./scanModel.ts";

export type AnnotationKind = "caliper" | "pin";

export interface ViewerAnnotation extends ViewerMeasurement {
  readonly kind: AnnotationKind;
  readonly scan: ScanKind;
  readonly slice: number;
  readonly a: NormPoint;
  readonly b: NormPoint;
  readonly region: string;
  readonly index: number;
  readonly createdAt: number;
}

const isPoint = (p: unknown): boolean =>
  typeof p === "object" && p !== null && Number.isFinite((p as NormPoint).x) && Number.isFinite((p as NormPoint).y);

/** True when a measurement carries the demo viewer's own fields, not only those of the SDK contract. */
export function isViewerAnnotation(m: ViewerMeasurement): m is ViewerAnnotation {
  const a = m as Partial<ViewerAnnotation>;
  return (
    (a.kind === "pin" || (a.kind === "caliper" && Number.isFinite(a.value))) &&
    typeof a.scan === "string" &&
    Object.hasOwn(SCANS, a.scan) &&
    Number.isFinite(a.slice) &&
    typeof a.region === "string" &&
    isPoint(a.a) &&
    isPoint(a.b)
  );
}

export type DemoViewerEvent =
  | { readonly type: "measurementCreated"; readonly measurement: ViewerAnnotation }
  | { readonly type: "findingPinned"; readonly finding: ViewerAnnotation }
  | { readonly type: "annotationRemoved"; readonly id: string }
  | { readonly type: "annotationsCleared" }
  | { readonly type: "highlight"; readonly id: string | null }
  | { readonly type: "sliceChanged"; readonly slice: number }
  | { readonly type: "studyChanged"; readonly scan: ScanKind };

export type DemoViewerListener = (event: DemoViewerEvent) => void;

export function studyFor(scan: ScanKind): StudyContext {
  const s = SCANS[scan];
  return {
    studyInstanceUid: s.studyInstanceUid,
    accessionNumber: "SYN-ACC-" + s.modality,
    modality: s.modality,
    description: s.description,
    bodyPart: s.bodyPart,
  };
}

export function imageFor(scan: ScanKind, slice: number): ImageRef {
  const s = SCANS[scan];
  return {
    studyInstanceUid: s.studyInstanceUid,
    seriesInstanceUid: s.seriesInstanceUid,
    sopInstanceUid: s.seriesInstanceUid + "." + slice,
    frame: slice,
  };
}

/** Never restarts, also not for a new viewer: a reopened report must not mistake a new annotation for one it already has. */
let lastId = 0;

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

export class CanvasViewerAdapter extends MockViewerAdapter {
  private scan: ScanKind;
  private slice: number;
  private annotations: ViewerAnnotation[] = [];
  /** Numbers shown in labels (M1, F1, ...). Each study has its own, and they go on when it is opened again. */
  private counter = 0;
  private pinCounter = 0;
  private readonly counters = new Map<ScanKind, readonly [number, number]>();
  private highlighted: string | null = null;
  private readonly demoListeners = new Set<DemoViewerListener>();

  constructor(scan: ScanKind = "chest-ct") {
    super({ study: studyFor(scan), currentImage: imageFor(scan, Math.min(12, SCANS[scan].slices)) });
    this.scan = scan;
    this.slice = Math.min(12, SCANS[scan].slices);
  }

  get currentScan(): ScanKind {
    return this.scan;
  }

  get currentSlice(): number {
    return this.slice;
  }

  get highlightedId(): string | null {
    return this.highlighted;
  }

  listAnnotations(): readonly ViewerAnnotation[] {
    return [...this.annotations];
  }

  getAnnotation(id: string): ViewerAnnotation | undefined {
    return this.annotations.find((a) => a.id === id);
  }

  subscribeDemo(listener: DemoViewerListener): () => void {
    this.demoListeners.add(listener);
    return () => {
      this.demoListeners.delete(listener);
    };
  }

  private emitDemo(event: DemoViewerEvent): void {
    for (const l of this.demoListeners) l(event);
  }

  private syncMeasurements(): void {
    this.setMeasurements(this.annotations);
  }

  setScan(scan: ScanKind): void {
    if (scan === this.scan) return;
    this.counters.set(this.scan, [this.counter, this.pinCounter]);
    this.scan = scan;
    this.slice = Math.min(12, SCANS[scan].slices);
    this.annotations = [];
    [this.counter, this.pinCounter] = this.counters.get(scan) ?? [0, 0];
    this.highlighted = null;
    this.setStudy(studyFor(scan));
    this.setCurrentImage(imageFor(scan, this.slice));
    this.syncMeasurements();
    this.emitDemo({ type: "studyChanged", scan });
  }

  setSlice(slice: number): void {
    const max = SCANS[this.scan].slices;
    const next = Math.max(1, Math.min(max, Math.round(slice)));
    if (next === this.slice) return;
    this.slice = next;
    this.setCurrentImage(imageFor(this.scan, next));
    this.emitDemo({ type: "sliceChanged", slice: next });
  }

  /** Finish a caliper drag. Returns null for accidental clicks shorter than 2 mm. */
  addCaliper(a: NormPoint, b: NormPoint): ViewerAnnotation | null {
    const p1 = { x: clamp01(a.x), y: clamp01(a.y) };
    const p2 = { x: clamp01(b.x), y: clamp01(b.y) };
    const mm = distanceMm(this.scan, p1, p2);
    if (mm < 2) return null;
    this.counter += 1;
    const mid = { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 };
    const annotation: ViewerAnnotation = {
      id: "m-" + ++lastId,
      kind: "caliper",
      image: imageFor(this.scan, this.slice),
      scan: this.scan,
      slice: this.slice,
      a: p1,
      b: p2,
      region: regionFor(this.scan, mid),
      index: this.counter,
      value: Math.round(mm * 10) / 10,
      unit: "mm",
      label: "M" + this.counter + " " + formatMm(mm),
      createdAt: Date.now(),
    };
    this.annotations.push(annotation);
    this.syncMeasurements();
    this.emitDemo({ type: "measurementCreated", measurement: annotation });
    return annotation;
  }

  addPin(p: NormPoint): ViewerAnnotation {
    const pt = { x: clamp01(p.x), y: clamp01(p.y) };
    this.counter += 1;
    const pinNumber = ++this.pinCounter;
    const annotation: ViewerAnnotation = {
      id: "p-" + ++lastId,
      kind: "pin",
      image: imageFor(this.scan, this.slice),
      scan: this.scan,
      slice: this.slice,
      a: pt,
      b: pt,
      region: regionFor(this.scan, pt),
      index: pinNumber,
      label: "F" + pinNumber + " " + regionFor(this.scan, pt),
      createdAt: Date.now(),
    };
    this.annotations.push(annotation);
    this.syncMeasurements();
    this.emitDemo({ type: "findingPinned", finding: annotation });
    return annotation;
  }

  removeAnnotation(id: string): void {
    const before = this.annotations.length;
    this.annotations = this.annotations.filter((a) => a.id !== id);
    if (this.annotations.length === before) return;
    if (this.highlighted === id) this.highlighted = null;
    this.syncMeasurements();
    this.emitDemo({ type: "annotationRemoved", id });
  }

  clearAnnotations(): void {
    if (this.annotations.length === 0) return;
    this.annotations = [];
    this.highlighted = null;
    this.syncMeasurements();
    this.emitDemo({ type: "annotationsCleared" });
  }

  /** Jump to the annotation's slice and pulse it. Called by the viewer and by reporting widgets. */
  highlight(id: string | null): void {
    if (id === null) {
      this.highlighted = null;
      this.emitDemo({ type: "highlight", id: null });
      return;
    }
    const target = this.getAnnotation(id);
    if (!target) return;
    this.highlighted = id;
    this.setSlice(target.slice);
    this.focusedIds.push(id);
    this.emitDemo({ type: "highlight", id });
  }

  override focusMeasurement(measurementId: string): void {
    this.highlight(measurementId);
  }

  /** Convenience for demos: draw a caliper across the synthetic lesion on its peak slice. */
  measureLesion(): ViewerAnnotation | null {
    const l = LESIONS[this.scan];
    this.setSlice(l.peakSlice);
    return this.addCaliper({ x: l.x - l.r, y: l.y }, { x: l.x + l.r, y: l.y });
  }
}
