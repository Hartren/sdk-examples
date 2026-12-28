/**
 * Builds the Content-Security-Policy frame-ancestors directive for the guest Reporting iframe.
 * Accepts https:// addresses, plus http://localhost and http://127.0.0.1 for local development, and
 * keeps only their origin. Throws on anything else, including wildcards and hostnames containing ";".
 */
export function buildFrameAncestorsHeader(allowedHostOrigins: readonly string[]): string {
  if (allowedHostOrigins.length === 0) {
    return "frame-ancestors 'none'";
  }
  return `frame-ancestors 'self' ${allowedHostOrigins.map(exactOrigin).join(" ")}`;
}

function exactOrigin(raw: string): string {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error(`Refusing invalid frame ancestor origin: ${raw}`);
  }
  // The URL parser allows "*", ";" and "," in a hostname, and each has a meaning in the header.
  if (!/^[a-z0-9.-]+$/.test(parsed.hostname)) {
    throw new Error(`Refusing frame ancestor origin without an exact hostname: ${raw}`);
  }
  const isLocalhost = parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1";
  if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && isLocalhost)) {
    throw new Error(`Refusing non-HTTPS frame ancestor origin: ${raw}`);
  }
  return parsed.origin;
}
