# ohif

> **▶ Try it live:** [https://examples.hartren.com/?example=ohif](https://examples.hartren.com/?example=ohif) · [embed view](https://examples.hartren.com/?example=ohif&embed=1)
>
> The hosted demo shows the OHIF configuration and how OHIF events map to Hartren SDK calls, with no setup. Running OHIF itself with the Hartren extensions needs a local OHIF build (see below); the hosted OHIF viewer is at [https://viewer.hartren.com](https://viewer.hartren.com).

Shows how OHIF Viewer 3.13 consumes the Hartren **Reporting** and **Assistant** extensions without copying any private extension code.

## Public OHIF extensions package
Install the extensions and mode from the public OHIF extensions repository:
- Repository: `https://github.com/Hartren/hartren-ohif-extensions`
- Packages:
  - `@hartren/ohif-assistant-extension`
  - `@hartren/ohif-reporting-extension`
  - `@hartren/ohif-reporting-mode`

## Configuration
Copy `config/hartren.js` into your OHIF viewer's `platform/app/public/config/` directory, set `hartren.apiUrl` to your Hartren API base URL, and configure your sign-in method (popup sign-in or host frame token handoff — never place a tenant PAT in browser config).
