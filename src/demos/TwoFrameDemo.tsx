import { DemoHeader } from "./DemoHeader.tsx";
import { twoFrameExampleUrl } from "../route.ts";

/**
 * Interactive two-frame embed demo.
 *
 * The live example runs in its own page (two-frame/index.html), built as a separate entry so the
 * Reporting UI package it uses is loaded only here. It mounts surface=reporting and
 * surface=assistant in separate iframes, connected by TwoFrameHostRelay and TwoFrameClient.
 */
export function TwoFrameDemo() {
  const src = twoFrameExampleUrl(window.location.search);
  return (
    <div className="demo-page">
      <DemoHeader
        title="Two-Frame Embed (floating Assistant)"
        subtitle="Reporting and Assistant run in separate iframes, joined by TwoFrameHostRelay and TwoFrameClient. Drag the Assistant by its header anywhere over the viewer."
      >
        <nav className="layout-switch" aria-label="Iframe embed examples">
          <a className="seg" href="#/iframe" data-testid="tab-single-frame">
            Single frame
          </a>
          <a className="seg active" href="#/two-frame" aria-current="page" data-testid="tab-two-frame">
            Two frames
          </a>
        </nav>
        <a className="btn small" href={src} target="_blank" rel="noreferrer">
          Open standalone
        </a>
      </DemoHeader>
      <ul className="muted small" style={{ margin: 0, paddingLeft: 18 }}>
        <li>Strict CSS and JS isolation: each surface is its own document, separate from the host and from each other.</li>
        <li>The floating Assistant is not clipped by the Reporting iframe and can move over the viewer.</li>
        <li>The host brokers a direct MessageChannel between the frames, relays through the host when needed, and hands the same short-lived token to both verified frames.</li>
      </ul>
      <iframe
        src={src}
        title="Two-frame embed example"
        className="two-frame-host"
        data-testid="two-frame-example"
        style={{ width: "100%", height: "calc(100vh - 230px)", minHeight: 640, border: "1px solid var(--border)", borderRadius: "var(--radius)", background: "var(--panel)" }}
      />
    </div>
  );
}
