# Two-frame embed (floating Assistant)

> **▶ Try it live:** [https://examples.hartren.com/?example=two-frame](https://examples.hartren.com/?example=two-frame) · [standalone example](https://examples.hartren.com/two-frame/index.html)
>
> Runs in your browser with built-in mock data; no install, login, or API key needed.

Runs Hartren **Reporting** and **Assistant** in two separate iframes, so the Assistant can float and be dragged anywhere over the host page, outside the Reporting iframe.

- **Host page** (`index.html`, `src/host.ts`): creates `TwoFrameHostRelay` and `createDragShield` from `@hartren/reporting-ui`. The relay checks `event.origin` and `event.source` on every message and brokers a direct `MessageChannel` between the two frames once both finish the `hello`/`ready` handshake. It falls back to relaying `tool.call` and `tool.result` through the host when the direct channel is turned off. While the Assistant is dragged, the drag shield covers the iframes so they do not swallow pointer moves.
- **Reporting frame** (`reporting.html`, `src/reporting.ts`): `surface=reporting`. A `TwoFrameClient` answers tool calls from the Assistant (`report.getStatus`, `report.insertFindings`) and sends `report.changed` when the report is saved as preliminary or signed.
- **Assistant frame** (`assistant.html`, `src/assistant.ts`): `surface=assistant`. A `TwoFrameClient` sends `assistant.drag` deltas from its header and `assistant.resize` requests, calls Reporting tools, and shows the latest `report.changed`.
- **Token handoff**: both frames ask the host for a user token with `frameTokenSource` from `@hartren/auth/frame`. The host answers with `answerFrameTokenRequests`, using `relay.isAllowedSource` so only the two verified frames get a token. The demo host issues a placeholder token held in memory; a real host gets the token from its own backend (see [`iframe/`](../iframe/README.md#sign-the-frame-in)).

## Why two frames
- **Isolation:** each surface is its own document, with its own CSS and JS, separate from the host page and from the other surface.
- **Unclipped floating Assistant:** the Assistant iframe is placed by the host, so it is not limited to the Reporting iframe and can sit over the viewer.

## Try it
- Drag the Assistant by its dark header across the viewer and the Reporting iframe.
- In the Assistant, select **Get report status** or **Insert into Findings** to call the Reporting frame, and watch which transport carried the call.
- In Reporting, select **Save preliminary** or **Sign**: the Assistant shows the new report status.
- **Close Assistant**: Reporting keeps working. **Open Assistant** mounts it again and the host brokers a new channel.
- **Reload Assistant** or **Reload Reporting**: the reloaded frame rejoins the handshake.
- Turn off **Direct MessageChannel** to see the host-relay fallback.
- **Token request from another window**: a request that does not come from one of the two frames is ignored.

## Run locally
```bash
npm install
npm run dev
```
Then open `http://localhost:5173/two-frame/index.html`, or the demo tab at `http://localhost:5173/?example=two-frame`.
