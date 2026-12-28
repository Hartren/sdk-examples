/**
 * Demo routing.
 *
 * Deep links use a query parameter so they work on any static host and keep the page path at "/",
 * which matters because the build uses a relative asset base:
 *   ?example=<id>            open one demo (for example ?example=fhircast)
 *   ?example=<id>&embed=1    frameless mode for docs iframes (hides the top bar and "All demos" link)
 *   ?embed=1                 frameless gallery
 *
 * The hash routes (#/fhircast, #/embed/reporting, ...) still work and take precedence once the
 * hash is set, so in-app navigation and the iframe demo's embedded Reporting frame are unchanged.
 */

export const EXAMPLE_IDS = [
  "inline-react",
  "iframe",
  "two-frame",
  "web-component",
  "headless",
  "server-derive",
  "ohif",
  "template-builder",
  "fhircast",
  "hl7-orders",
  "assistant",
  "document-export",
  "dicom-sr-export",
  "dicom-sr-import",
  "dicom-sr-finding-links",
  "external-image-ai",
] as const;

export interface LocationParts {
  readonly search: string;
  readonly hash: string;
}

export interface ResolvedRoute {
  /** Route path such as "/" (gallery), "/fhircast", or "/embed/reporting". */
  readonly route: string;
  /** True when ?embed=1 asked for the frameless layout. */
  readonly embed: boolean;
}

export function resolveRoute({ search, hash }: LocationParts): ResolvedRoute {
  const params = new URLSearchParams(search);
  const embedValue = params.get("embed");
  const embed = embedValue === "1" || embedValue === "true";

  const hashRoute = hash.replace(/^#/, "");
  if (hashRoute) return { route: hashRoute, embed };

  const example = (params.get("example") ?? "").trim().replace(/^\/+/, "").replace(/\/+$/, "");
  if (example) return { route: "/" + example, embed };

  return { route: "/", embed };
}

/** Standalone two-frame example page, keeping ?embed=1 so it stays frameless inside a docs embed. */
export function twoFrameExampleUrl(search: string): string {
  const embed = new URLSearchParams(search).get("embed");
  const suffix = embed === "1" || embed === "true" ? "?embed=1" : "";
  return "./two-frame/index.html" + suffix;
}
