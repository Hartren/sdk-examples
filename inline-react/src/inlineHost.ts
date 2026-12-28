/**
 * Host controller for the inline React example.
 * Bridges a ViewerAdapter with the ReportingPanel layout lifecycle and token provider.
 */
import {
  MockViewerAdapter,
  type StudyContext,
  type ViewerAdapter,
  type ViewerMeasurement,
} from "../../viewer-adapter-mock/src/mockViewerAdapter.ts";

export type PanelLayout = "collapsed" | "docked" | "expanded";

export interface InlineHostConfig {
  readonly apiBaseUrl: string;
  readonly getAccessToken: () => Promise<string | null>;
  readonly adapter?: ViewerAdapter;
}

export interface InlineHostState {
  layout: PanelLayout;
  study: StudyContext | null;
  measurements: readonly ViewerMeasurement[];
}

export class InlineReactHostController {
  readonly adapter: ViewerAdapter;
  private layout: PanelLayout = "collapsed";
  private study: StudyContext | null = null;
  private measurements: readonly ViewerMeasurement[] = [];
  private readonly unsubs: Array<() => void> = [];
  private readonly config: InlineHostConfig;

  constructor(config: InlineHostConfig) {
    this.config = config;
    this.adapter = config.adapter ?? new MockViewerAdapter();
  }

  async start(): Promise<InlineHostState> {
    this.study = await this.adapter.getStudyContext();
    this.measurements = await this.adapter.listMeasurements();
    this.unsubs.push(
      this.adapter.subscribeStudy((study) => {
        this.study = study;
      }),
      this.adapter.subscribeMeasurements((measurements) => {
        this.measurements = measurements;
      })
    );
    return this.getState();
  }

  async setLayout(next: PanelLayout): Promise<boolean> {
    if (next === "collapsed") {
      this.layout = "collapsed";
      return true;
    }
    const token = await this.config.getAccessToken();
    if (!token) {
      return false;
    }
    this.layout = next;
    return true;
  }

  async toggle(): Promise<boolean> {
    return this.layout === "collapsed" ? this.setLayout("docked") : this.setLayout("collapsed");
  }

  getState(): InlineHostState {
    return {
      layout: this.layout,
      study: this.study,
      measurements: this.measurements,
    };
  }

  stop(): void {
    for (const off of this.unsubs.splice(0)) off();
  }
}
