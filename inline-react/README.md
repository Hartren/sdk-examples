# inline-react

> **▶ Try it live:** [https://examples.hartren.com/?example=inline-react](https://examples.hartren.com/?example=inline-react) · [embed view](https://examples.hartren.com/?example=inline-react&embed=1)
>
> Runs in your browser with the built-in mock; no install, login, or API key needed.

Shows how a React host mounts Hartren **Reporting** inline alongside a viewer using `@hartren/reporting-ui` (`ReportCreator` + `ReportingPanel`), and how a host follows its viewer through a `ViewerAdapter`.

## Key pieces
- `src/inlineHost.ts` wires a `MockViewerAdapter` to the host-facing `ReportingPanel` layout state (`collapsed` | `docked` | `expanded`), forwards study/measurement updates, and supplies a `getAccessToken` callback backed by your host session (never a PAT in the browser).
- `src/App.example.tsx` shows the React component structure for mounting `controller.UI` with toolbar buttons calling `panel.toggle()` and `panel.setLayout('expanded')`. It does not send viewer measurements to the report: `ReportCreator.init` has no option for a `ViewerAdapter`.

## Running in your React app
1. Use React 18, and install `@hartren/reporting-ui`, `@hartren/assistant-js`, and `@hartren/reporting`.
2. Replace `getAccessToken` with a call to your backend's token endpoint (which exchanges your server-only PAT via `POST /api/Token/user-exchange`).
3. Render `<InlineReportingApp apiBaseUrl="https://api.hartren.com/api" getAccessToken={getAccessToken} />`, and put your viewer inside its `<main>`. Keep `getAccessToken` the same function between renders (define it outside the component, or use `useCallback`), because a new one starts a new `ReportCreator`.
