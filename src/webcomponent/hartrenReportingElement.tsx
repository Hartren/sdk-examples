/**
 * <hartren-reporting> custom element with its own UI (rendered in shadow DOM).
 *
 * Host -> element: attributes  study-uid, layout
 *                  events      element.dispatchEvent(new CustomEvent("hartren:measurement", { detail }))
 *                              element.dispatchEvent(new CustomEvent("hartren:highlight-item", { detail: { id } }))
 * Element -> host: events      hartren:highlight-item { id }  (user clicked an item)
 *                              hartren:remove-item { id }
 *                              hartren:clear-items {}  (New report)
 *                              hartren:report-drafted { reportId }  (a report was created or opened)
 *                              hartren:report-signed { reportId, scan, status, sections }
 *                              hartren:layout-changed { layout }
 */
import { createRoot, type Root } from "react-dom/client";
import { useEffect, useState } from "react";
import { ReportingWidget } from "../reporting/ReportingWidget.tsx";
import { ReportingPanelController, type PanelLayout, PANEL_LAYOUTS } from "../reporting/mockReportingApi.ts";
import type { ViewerMeasurement } from "../../viewer-adapter-mock/src/mockViewerAdapter.ts";
import { measurementsFrom } from "../demos/embedProtocol.ts";
import type { ScanKind } from "../viewer/scanModel.ts";
import { noStudyMessage, scanFromStudyUid } from "../reporting/ReportingWidget.tsx";
import widgetCss from "../styles.css?inline";

interface ElementState {
  scan: ScanKind;
  /** Message shown instead of a report when study-uid is removed or unknown. */
  noStudy: string | null;
  layout: PanelLayout;
  annotations: ViewerMeasurement[];
  highlightId: string | null;
}

interface ElementStore {
  state: ElementState;
  listeners: Set<() => void>;
  panel: ReportingPanelController;
}

function ElementApp({ host }: { host: HartrenReportingElement }) {
  const store = host.store;
  const [, setTick] = useState(0);
  useEffect(() => {
    const l = () => setTick((n) => n + 1);
    store.listeners.add(l);
    return () => {
      store.listeners.delete(l);
    };
  }, [store]);
  const { state, panel } = store;

  useEffect(() => {
    if (panel.layout !== state.layout) panel.setLayout(state.layout);
  }, [panel, state.layout]);

  useEffect(() => {
    if (state.highlightId) {
      store.state = { ...store.state, highlightId: null };
    }
  }, [state.highlightId, store]);

  return (
    <ReportingWidget
      scan={state.scan}
      noStudy={state.noStudy}
      externalAnnotations={state.annotations}
      panel={panel}
      allowTemplateChange={false}
      onHighlight={(id) => host.dispatchEvent(new CustomEvent("hartren:highlight-item", { detail: { id }, bubbles: true }))}
      onRemove={(id) => {
        store.state = { ...store.state, annotations: store.state.annotations.filter((a) => a.id !== id) };
        for (const l of store.listeners) l();
        host.dispatchEvent(new CustomEvent("hartren:remove-item", { detail: { id }, bubbles: true }));
      }}
      onClear={() => {
        store.state = { ...store.state, annotations: [] };
        for (const l of store.listeners) l();
        host.dispatchEvent(new CustomEvent("hartren:clear-items", { detail: {}, bubbles: true }));
      }}
      onDrafted={(reportId) => host.dispatchEvent(new CustomEvent("hartren:report-drafted", { detail: { reportId }, bubbles: true }))}
      onSigned={(report) => host.dispatchEvent(new CustomEvent("hartren:report-signed", { detail: report, bubbles: true }))}
    />
  );
}

export class HartrenReportingElement extends HTMLElement {
  static get observedAttributes() {
    return ["study-uid", "layout"];
  }

  /**
   * Kept on the element, not in a variable of this file: when the dev server reloads this file,
   * a page that is already open must still find it, or the panel goes blank.
   */
  readonly store: ElementStore;
  private root: Root | null = null;
  private mount: HTMLDivElement | null = null;

  constructor() {
    super();
    const layoutAttr = this.getAttribute("layout");
    const layout: PanelLayout = PANEL_LAYOUTS.includes(layoutAttr as PanelLayout) ? (layoutAttr as PanelLayout) : "docked";
    const panel = new ReportingPanelController(layout);
    const store: ElementStore = {
      state: {
        scan: scanFromStudyUid(this.getAttribute("study-uid")) ?? "chest-ct",
        noStudy: null,
        layout,
        annotations: [],
        highlightId: null,
      },
      listeners: new Set(),
      panel,
    };
    this.store = store;
    panel.onLayoutChanged((layout) => {
      if (this.getAttribute("layout") !== layout) this.setAttribute("layout", layout);
      this.dispatchEvent(new CustomEvent("hartren:layout-changed", { detail: { layout }, bubbles: true }));
    });
  }

  connectedCallback() {
    if (!this.shadowRoot) {
      const shadow = this.attachShadow({ mode: "open" });
      const style = document.createElement("style");
      style.textContent = widgetCss + "\n:host{display:block;height:100%;}";
      shadow.appendChild(style);
      this.mount = document.createElement("div");
      this.mount.className = "wc-mount";
      shadow.appendChild(this.mount);
    }
    this.addEventListener("hartren:measurement", this.onMeasurement as EventListener);
    if (this.mount && !this.root) {
      this.root = createRoot(this.mount);
      this.root.render(<ElementApp host={this} />);
    }
  }

  disconnectedCallback() {
    this.removeEventListener("hartren:measurement", this.onMeasurement as EventListener);
    const root = this.root;
    this.root = null;
    if (root) setTimeout(() => root.unmount(), 0);
  }

  attributeChangedCallback(name: string, _old: string | null, value: string | null) {
    const store = this.store;
    if (name === "study-uid") {
      const scan = scanFromStudyUid(value) ?? store.state.scan;
      const noStudy = noStudyMessage(value);
      if (scan !== store.state.scan || noStudy !== store.state.noStudy) store.state = { ...store.state, scan, noStudy, annotations: [] };
    } else if (name === "layout" && PANEL_LAYOUTS.includes(value as PanelLayout)) {
      store.state = { ...store.state, layout: value as PanelLayout };
    }
    for (const l of store.listeners) l();
  }

  private onMeasurement = (event: CustomEvent<{ annotations?: unknown[]; annotation?: unknown }>) => {
    const store = this.store;
    const detail = event.detail ?? {};
    if (detail.annotations) store.state = { ...store.state, annotations: measurementsFrom(detail.annotations) };
    else if (detail.annotation) store.state = { ...store.state, annotations: [...store.state.annotations, ...measurementsFrom([detail.annotation])] };
    for (const l of store.listeners) l();
  };

  /** Programmatic API mirroring the layout attribute. */
  get layout(): string {
    return this.store.panel.layout;
  }

  set layout(value: PanelLayout) {
    this.setAttribute("layout", value);
  }
}

export function registerHartrenReporting(tag = "hartren-reporting"): void {
  if (!customElements.get(tag)) customElements.define(tag, HartrenReportingElement);
}

declare global {
  interface HTMLElementTagNameMap {
    "hartren-reporting": HartrenReportingElement;
  }
}
