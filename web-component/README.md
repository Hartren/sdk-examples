# web-component

> **▶ Try it live:** [https://examples.hartren.com/?example=web-component](https://examples.hartren.com/?example=web-component) · [embed view](https://examples.hartren.com/?example=web-component&embed=1)
>
> Runs in your browser with the built-in mock; no install, login, or API key needed. The zero-build page in this folder is for running locally (see below).

Plain HTML page hosting `<hartren-reporting>` with **no build step**.

## Files
- `hartren-reporting-element.js`: lightweight custom element wrapping the Reporting guest iframe with `allow="microphone"`, origin-checked `postMessage` study context updates (`source: "hartren-reporting"`, `version: 1`), and custom DOM events (`hartren:ready`, `hartren:report.signed`).
- `index.html`: zero-build static page demonstrating attribute configuration and study switching.

## Run locally
Serve this directory with any static HTTP server:
```bash
npx serve web-component
```

## Production custom element
For production apps, `@hartren/reporting-ui` exports the Shadow DOM `<hartren-reporting>` custom element (`HartrenReportingElement` and `registerHartrenReportingElement`) with `--hartren-*` theme tokens, JS property bindings (`tokenSource`, `adapter`, `assistantAgent`, `appConfig`), and composed DOM events (`hartren-ready`, `report-drafted`, `report-updated`, `report-signed`, `auth-required`, `hartren-error`, `assistant-toggle-requested`).
