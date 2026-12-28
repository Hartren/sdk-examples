/** The reason in an error response, for example " The Tools field is required." Never an HTML page. */
export function serverReason(parsed: unknown): string {
  const clean = (v: unknown): string => {
    const text = typeof v === "string" ? v.trim() : "";
    return text.startsWith("<") ? "" : text.length > 300 ? text.slice(0, 300) + "…" : text;
  };
  if (!parsed || typeof parsed !== "object") return clean(parsed);
  const d = parsed as Record<string, unknown>;
  if (d.errors && typeof d.errors === "object") {
    const all = Object.values(d.errors).flat().map(clean).filter(Boolean);
    if (all.length > 0) return clean(all.join(" "));
  }
  if (d.error && typeof d.error === "object") return serverReason(d.error);
  // `error` is often only a code, such as "encrypted", next to a readable message.
  return [d.message, d.detail, d.error, d.title].map(clean).find(Boolean) ?? "";
}
