import { useEffect, useRef, useState, useSyncExternalStore, type RefObject } from "react";
import { useApiMode } from "./apiMode.tsx";
import { liveConfigProblem } from "../config.ts";
import { SESSION_EXPIRED_MESSAGE } from "./liveSignIn.ts";
import { liveSignIn } from "./liveSignInApp.tsx";

function useLiveSignIn() {
  return useSyncExternalStore(liveSignIn.subscribe, liveSignIn.get, liveSignIn.get);
}

/** Demos grouped by what an integrator is trying to do, so the bar stays on one row as demos are added. */
const NAV_GROUPS = [
  {
    label: "Embed",
    items: [
      ["/inline-react", "Inline React", "React panel beside a canvas viewer"],
      ["/iframe", "Iframe", "Origin-checked postMessage sync"],
      ["/web-component", "Web Component", "Custom element, no framework"],
      ["/headless", "Headless", "Your own UI on the SDK"],
      ["/server-derive", "Server Derive", "Backend-only Derive calls"],
    ],
  },
  {
    label: "Reporting",
    items: [
      ["/template-builder", "Template Builder", "Author structured report templates"],
      ["/assistant", "Assistant", "Dictation, transcription and Q&A"],
      ["/document-export", "Document & Export", "JSON, FHIR R4 and printable output"],
    ],
  },
  {
    label: "Integrations",
    items: [
      ["/ohif", "OHIF", "Viewer extension and configuration"],
      ["/fhircast", "FHIRcast & SMART", "Context sync and SMART launch"],
      ["/hl7-orders", "HL7 & Orders", "ORM orders in, ORU results out"],
    ],
  },
  {
    label: "DICOM SR",
    items: [
      ["/dicom-sr-export", "DICOM SR Export", "Write TID 1500 .dcm files"],
      ["/dicom-sr-import", "DICOM SR Import", "Read TID 1500 and TID 2000"],
      ["/dicom-sr-finding-links", "Finding Links", "Tie measurements to findings"],
    ],
  },
] as const;

/** Closes an open popup on an outside press or Escape. */
function useDismiss(ref: RefObject<HTMLElement>, open: boolean, close: () => void) {
  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      // Return focus to the control that opened the popup before its content unmounts.
      ref.current?.querySelector<HTMLElement>('[aria-expanded="true"]')?.focus();
      close();
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  });
}

function DemoNav({ route }: { route: string }) {
  const ref = useRef<HTMLElement>(null);
  const [group, setGroup] = useState<string | null>(null);
  const [drawer, setDrawer] = useState(false);
  const close = () => {
    setGroup(null);
    setDrawer(false);
  };
  useDismiss(ref, group !== null || drawer, close);
  useEffect(close, [route]);

  return (
    <nav className="topnav" aria-label="Demos" ref={ref}>
      <button
        type="button"
        className="nav-trigger nav-drawer-toggle"
        aria-expanded={drawer}
        aria-controls="nav-groups"
        onClick={() => setDrawer((d) => !d)}
      >
        Demos
        <Chevron />
      </button>
      <div id="nav-groups" className={"nav-groups" + (drawer ? " open" : "")}>
        {NAV_GROUPS.map(({ label, items }, i) => {
          const open = group === label;
          const current = items.some(([path]) => path === route);
          return (
            <div key={label} className="nav-group">
              <button
                type="button"
                className={"nav-trigger" + (current ? " active" : "")}
                aria-expanded={open}
                aria-controls={"nav-menu-" + i}
                onClick={() => setGroup(open ? null : label)}
              >
                {label}
                <Chevron />
              </button>
              <div id={"nav-menu-" + i} className="nav-menu" hidden={!open}>
                {items.map(([path, name, hint]) => (
                  <a
                    key={path}
                    href={"#" + path}
                    className={path === route ? "active" : ""}
                    aria-current={path === route ? "page" : undefined}
                    onClick={close}
                  >
                    <span className="nav-name">{name}</span>
                    <span className="nav-hint">{hint}</span>
                  </a>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </nav>
  );
}

function Chevron() {
  return (
    <svg className="chevron" viewBox="0 0 12 12" width="12" height="12" aria-hidden="true">
      <path d="M3 4.5 6 7.5 9 4.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** Nothing is sent while typing: the address and token are used only after Apply. */
function LiveSettings({ onApplied }: { onApplied: () => void }) {
  const api = useApiMode();
  const signIn = useLiveSignIn();
  const [baseUrl, setBaseUrl] = useState(api.baseUrl);
  const [token, setToken] = useState(api.token);
  const [tried, setTried] = useState(false);
  const [copied, setCopied] = useState(false);
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (copiedTimer.current !== null) clearTimeout(copiedTimer.current);
    },
    []
  );
  // A sign-in (or a refresh) applies a token from outside this form: show it in the field.
  // Each field follows only its own applied value, so a token refresh does not reset a base URL
  // the user typed but has not applied yet.
  useEffect(() => {
    setToken(api.token);
  }, [api.token]);
  useEffect(() => {
    setBaseUrl(api.baseUrl);
  }, [api.baseUrl]);
  const changed = baseUrl.trim() !== api.baseUrl || token.trim() !== api.token;
  const problem = tried || !changed ? liveConfigProblem({ baseUrl, token }) : null;
  const signedIn = signIn.kind === "signed-in";

  const copyToken = async () => {
    try {
      await navigator.clipboard.writeText(token.trim());
      setCopied(true);
      if (copiedTimer.current !== null) clearTimeout(copiedTimer.current);
      copiedTimer.current = setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  return (
    <form
      className="mode-popover"
      onSubmit={(e) => {
        e.preventDefault();
        setTried(true);
        if (liveConfigProblem({ baseUrl, token })) return;
        api.apply({ mode: "live", baseUrl: baseUrl.trim(), token: token.trim() });
        onApplied();
      }}
    >
      <div className="signin-block">
        {signedIn ? (
          <div className="signin-row" data-testid="signed-in">
            <span className="small">
              Signed in{signIn.label ? " as " : ""}
              {signIn.label && <strong>{signIn.label}</strong>}
            </span>
            <button type="button" className="btn small" onClick={() => liveSignIn.signOut()} data-testid="sign-out">
              Sign out
            </button>
          </div>
        ) : (
          <button
            type="button"
            className="btn primary small signin-button"
            disabled={signIn.kind === "signing-in"}
            onClick={() => void liveSignIn.signIn(baseUrl)}
            data-testid="sign-in"
          >
            {signIn.kind === "signing-in" ? "Waiting for sign-in…" : "Sign in with Hartren"}
          </button>
        )}
        {signIn.kind === "expired" && (
          <p className="mode-problem small" role="alert" data-testid="session-expired">
            {SESSION_EXPIRED_MESSAGE}
          </p>
        )}
        {signIn.kind === "signed-out" && signIn.message && (
          <p className="mode-problem small" role="status" data-testid="sign-in-error">
            {signIn.message}
          </p>
        )}
        {!signedIn && (
          <p className="muted small">
            Sign in with your Hartren account to get an access token for Live mode, or paste a bearer token below.
          </p>
        )}
      </div>
      <label className="field">
        <span>API base URL</span>
        <input value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} data-testid="live-base-url" />
      </label>
      {problem && !signedIn && (
        <p className="mode-problem small" role="status" data-testid="live-problem">
          {problem}
        </p>
      )}
      <label className="field">
        <span>Bearer token (kept in memory only)</span>
        <input type="password" value={token} onChange={(e) => setToken(e.target.value)} autoComplete="off" data-testid="live-token" />
      </label>
      <div className="signin-row">
        <button type="submit" className="btn small" data-testid="live-apply">
          Apply
        </button>
        <button type="button" className="btn small" disabled={!token.trim()} onClick={() => void copyToken()} data-testid="copy-token">
          {copied ? "Copied" : "Copy token"}
        </button>
      </div>
      <p className="muted small">
        Nothing is sent to a new address or with a new token until you click Apply. Live mode then sends the reporting and
        Assistant actions in every demo from this browser to your Hartren API with this bearer token. Switch back to Built-in
        Mock at any time.
      </p>
    </form>
  );
}

function ModeToggle() {
  const api = useApiMode();
  const ref = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const live = api.mode === "live";
  const problem = live ? liveConfigProblem(api) : null;
  const signIn = useLiveSignIn();
  useDismiss(ref, open, () => setOpen(false));

  return (
    <div className="mode-toggle" ref={ref}>
      {live && (
        <button
          type="button"
          className="mode-configure"
          aria-expanded={open}
          title={problem ?? undefined}
          onClick={() => setOpen((o) => !o)}
        >
          <span className={"mode-dot" + (problem ? " warn" : "")} aria-hidden="true" />
          Configure
        </button>
      )}
      {live && signIn.kind === "expired" && !open && (
        <button type="button" className="mode-expired" onClick={() => setOpen(true)} data-testid="session-expired-cue">
          {SESSION_EXPIRED_MESSAGE}
        </button>
      )}
      <div className="mode-switch" role="group" aria-label="API mode">
        <button
          type="button"
          className={live ? "" : "active"}
          aria-pressed={!live}
          onClick={() => {
            api.setMode("mock");
            setOpen(false);
          }}
          data-testid="mode-mock"
        >
          <span className="wide-only">Built-in </span>Mock
        </button>
        <button
          type="button"
          className={live ? "active" : ""}
          aria-pressed={live}
          onClick={() => {
            api.setMode("live");
            setOpen(true);
          }}
          data-testid="mode-live"
        >
          Live<span className="wide-only"> Hartren API</span>
        </button>
      </div>
      {live && open && <LiveSettings onApplied={() => setOpen(false)} />}
    </div>
  );
}

export function TopBar({ route }: { route: string }) {
  return (
    <header className="topbar">
      <a className="brand" href="#/">
        <img className="brand-logo" src="./hartren-lockup-light.svg" alt="Hartren" width="420" height="135" />
        <span className="brand-sub">SDK Demos</span>
      </a>
      <DemoNav route={route} />
      <ModeToggle />
    </header>
  );
}
