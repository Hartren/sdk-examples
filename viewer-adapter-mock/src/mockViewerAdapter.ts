/**
 * Reference ViewerAdapter implementation using synthetic, de-identified data only.
 * Mirrors the @hartren/reporting ViewerAdapter contract v0.
 */

export type Unsubscribe = () => void;

export interface AdapterCapabilities {
  readonly measurements: boolean;
  readonly focusMeasurement: boolean;
  readonly captureImage: boolean;
  readonly keyImages: boolean;
  readonly launchContext: boolean;
  readonly showImage?: boolean;
}

/** Study identifiers only — never patient name, MRN, or birth date. */
export interface StudyContext {
  readonly studyInstanceUid: string;
  readonly accessionNumber?: string;
  readonly modality?: string;
  readonly description?: string;
  readonly bodyPart?: string;
}

export interface ImageRef {
  readonly studyInstanceUid: string;
  readonly seriesInstanceUid: string;
  readonly sopInstanceUid: string;
  readonly frame?: number;
}

export interface ViewerMeasurement {
  readonly id: string;
  readonly image: ImageRef;
  readonly kind: string;
  readonly label?: string;
  readonly value?: number;
  readonly unit?: string;
}

export interface LaunchContext {
  readonly study: StudyContext;
  readonly templateId?: string;
}

export interface ViewerAdapter {
  readonly id: string;
  readonly capabilities: AdapterCapabilities;
  getStudyContext(): Promise<StudyContext | null>;
  subscribeStudy(onChange: (study: StudyContext | null) => void): Unsubscribe;
  getCurrentImage(): Promise<ImageRef | null>;
  subscribeCurrentImage(onChange: (image: ImageRef | null) => void): Unsubscribe;
  listMeasurements(): Promise<readonly ViewerMeasurement[]>;
  subscribeMeasurements(onChange: (measurements: readonly ViewerMeasurement[]) => void): Unsubscribe;
  focusMeasurement?(measurementId: string): void;
  showImage?(image: Partial<ImageRef>): void;
  captureImage?(): Promise<Blob>;
  getLaunchContext?(): LaunchContext | null;
}

export const SYNTHETIC_CHEST_CT: StudyContext = {
  studyInstanceUid: "2.25.10000000000000000000000000000001",
  accessionNumber: "SYN-ACC-0001",
  modality: "CT",
  description: "CT CHEST WITHOUT CONTRAST",
  bodyPart: "CHEST",
};

export const SYNTHETIC_IMAGE: ImageRef = {
  studyInstanceUid: SYNTHETIC_CHEST_CT.studyInstanceUid,
  seriesInstanceUid: "2.25.10000000000000000000000000000002",
  sopInstanceUid: "2.25.10000000000000000000000000000003",
  frame: 1,
};

export class MockViewerAdapter implements ViewerAdapter {
  readonly id = "mock-viewer-adapter";
  readonly capabilities: AdapterCapabilities = {
    measurements: true,
    focusMeasurement: true,
    captureImage: true,
    keyImages: false,
    launchContext: true,
    showImage: true,
  };

  private study: StudyContext | null;
  private currentImage: ImageRef | null;
  private measurements: ViewerMeasurement[];
  readonly focusedIds: string[] = [];
  readonly shownImages: Array<Partial<ImageRef>> = [];

  private readonly studyListeners = new Set<(study: StudyContext | null) => void>();
  private readonly imageListeners = new Set<(image: ImageRef | null) => void>();
  private readonly measurementListeners = new Set<(measurements: readonly ViewerMeasurement[]) => void>();

  constructor(init?: {
    study?: StudyContext | null;
    currentImage?: ImageRef | null;
    measurements?: ViewerMeasurement[];
  }) {
    this.study = init?.study === undefined ? SYNTHETIC_CHEST_CT : init.study;
    this.currentImage = init?.currentImage === undefined ? SYNTHETIC_IMAGE : init.currentImage;
    this.measurements = init?.measurements ? [...init.measurements] : [];
  }

  async getStudyContext(): Promise<StudyContext | null> {
    return this.study;
  }

  subscribeStudy(onChange: (study: StudyContext | null) => void): Unsubscribe {
    this.studyListeners.add(onChange);
    return () => {
      this.studyListeners.delete(onChange);
    };
  }

  setStudy(study: StudyContext | null): void {
    this.study = study;
    for (const listener of this.studyListeners) listener(study);
  }

  async getCurrentImage(): Promise<ImageRef | null> {
    return this.currentImage;
  }

  subscribeCurrentImage(onChange: (image: ImageRef | null) => void): Unsubscribe {
    this.imageListeners.add(onChange);
    return () => {
      this.imageListeners.delete(onChange);
    };
  }

  setCurrentImage(image: ImageRef | null): void {
    this.currentImage = image;
    for (const listener of this.imageListeners) listener(image);
  }

  async listMeasurements(): Promise<readonly ViewerMeasurement[]> {
    return [...this.measurements];
  }

  subscribeMeasurements(onChange: (measurements: readonly ViewerMeasurement[]) => void): Unsubscribe {
    this.measurementListeners.add(onChange);
    return () => {
      this.measurementListeners.delete(onChange);
    };
  }

  setMeasurements(next: readonly ViewerMeasurement[]): void {
    this.measurements = [...next];
    const snapshot = [...this.measurements];
    for (const listener of this.measurementListeners) listener(snapshot);
  }

  focusMeasurement(measurementId: string): void {
    if (this.measurements.some((m) => m.id === measurementId)) {
      this.focusedIds.push(measurementId);
    }
  }

  showImage(image: Partial<ImageRef>): void {
    this.shownImages.push(image);
  }

  async captureImage(): Promise<Blob> {
    return new Blob(["synthetic-png-bytes"], { type: "image/png" });
  }

  getLaunchContext(): LaunchContext | null {
    return this.study ? { study: this.study } : null;
  }
}
