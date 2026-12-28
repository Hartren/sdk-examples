import type { ReactNode } from "react";

/** In frameless embed mode, keep ?embed=1 when going back to the gallery. */
function backHref(): string {
  const params = new URLSearchParams(window.location.search);
  const e = params.get("embed");
  return e === "1" || e === "true" ? "?embed=1" : "#/";
}

export function DemoHeader({ title, subtitle, children }: { title: string; subtitle?: string; children?: ReactNode }) {
  return (
    <header className="demo-header">
      <a className="back" href={backHref()} aria-label="All demos" title="All demos">
        <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M9.5 3.5 5 8l4.5 4.5" />
        </svg>
      </a>
      <div className="demo-header-text">
        <h1>{title}</h1>
        {subtitle && <p>{subtitle}</p>}
      </div>
      {children && <div className="demo-header-actions">{children}</div>}
    </header>
  );
}
