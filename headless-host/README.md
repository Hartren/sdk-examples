# headless-host

> **▶ Try it live:** [https://examples.hartren.com/?example=headless](https://examples.hartren.com/?example=headless) · [embed view](https://examples.hartren.com/?example=headless&embed=1)
>
> Runs in your browser with the built-in mock; no install, login, or API key needed. The Node script in this folder runs the same flow from the command line (see below).

Shows a host that:
1. **Owns its own templates** and sends the template **inline** on `POST /StructuredReport/Generate` (nothing stored in Hartren's template library).
2. Builds a **custom headless Assistant widget** on top of `@hartren/assistant-js` with a custom prior-document upload window and open/close lifecycle events (`assistant:open`, `assistant:close`).

## Run the mock demo
```bash
npm run example:inline-generate
```
