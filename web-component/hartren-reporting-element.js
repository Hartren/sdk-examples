/**
 * Zero-build <hartren-reporting> custom element.
 * Embeds the Hartren Reporting guest frame and speaks embed envelope v1.
 */
const EMBED_SOURCE = "hartren-reporting";
const EMBED_VERSION = 1;

export class HartrenReportingElement extends HTMLElement {
  static get observedAttributes() {
    return ["src", "study-uid", "modality"];
  }

  constructor() {
    super();
    this._iframe = null;
    this._onMessage = this._handleMessage.bind(this);
  }

  connectedCallback() {
    if (!this._iframe) {
      const iframe = document.createElement("iframe");
      iframe.setAttribute("allow", "microphone");
      iframe.style.width = "100%";
      iframe.style.height = "100%";
      iframe.style.border = "0";
      iframe.title = "Hartren Reporting";
      this._iframe = iframe;
      this.appendChild(iframe);
    }
    this._syncSrc();
    window.addEventListener("message", this._onMessage);
  }

  disconnectedCallback() {
    window.removeEventListener("message", this._onMessage);
  }

  attributeChangedCallback(name) {
    if (name === "src") {
      this._syncSrc();
    } else if (name === "study-uid" || name === "modality") {
      this.setStudy({
        studyInstanceUid: this.getAttribute("study-uid") || "",
        modality: this.getAttribute("modality") || undefined,
      });
    }
  }

  setStudy(study) {
    if (!this._iframe || !this._iframe.contentWindow || !study || !study.studyInstanceUid) return;
    const targetOrigin = this._targetOrigin();
    if (!targetOrigin) return;
    this._iframe.contentWindow.postMessage(
      {
        source: EMBED_SOURCE,
        version: EMBED_VERSION,
        type: "context.set",
        payload: { study },
      },
      targetOrigin
    );
  }

  _syncSrc() {
    const src = this.getAttribute("src");
    if (this._iframe && src && this._iframe.src !== src) {
      this._iframe.src = src;
    }
  }

  _targetOrigin() {
    const src = this.getAttribute("src");
    if (!src) return null;
    try {
      return new URL(src, window.location.href).origin;
    } catch {
      return null;
    }
  }

  _handleMessage(event) {
    const targetOrigin = this._targetOrigin();
    if (!targetOrigin || event.origin !== targetOrigin) return;
    const data = event.data;
    if (!data || data.source !== EMBED_SOURCE || data.version !== EMBED_VERSION) return;
    this.dispatchEvent(new CustomEvent("hartren:" + data.type, { detail: data.payload }));
  }
}

if (typeof customElements !== "undefined" && !customElements.get("hartren-reporting")) {
  customElements.define("hartren-reporting", HartrenReportingElement);
}
