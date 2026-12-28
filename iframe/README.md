# iframe

> **▶ Try it live:** [https://examples.hartren.com/?example=iframe](https://examples.hartren.com/?example=iframe) · [embed view](https://examples.hartren.com/?example=iframe&embed=1)
>
> Runs in your browser with the built-in mock; no install, login, or API key needed.

Shows a single guest iframe holding Hartren **Reporting** and **Assistant**:
- **Host backend** (`src/tokenExchange.ts`): exchanges a server-only tenant PAT for a short-lived user access token via `POST /api/Token/user-exchange`. The PAT never touches the browser. The request sends the PAT as `Authorization: PAT <pat>` and an RFC 8693 token exchange body: `grant_type=urn:ietf:params:oauth:grant-type:token-exchange`, `subject_token=<external user id>`, and `subject_token_type=urn:hartren:params:oauth:token-type:user-id`.
- **Host page** (`src/frameHost.ts`): `answerTokenRequests` signs the guest frame in by answering its token requests with [`@hartren/auth`](https://www.npmjs.com/package/@hartren/auth). It also sends study context + measurements using the `@hartren/reporting` embed envelope v1 (`source: "hartren-reporting"`, `version: 1`). The host sends `context.set` and `measurements.changed`; the frame sends `ready`, `report.drafted`, `report.updated`, `report.signed`, `auth.required`, `measurement.focus`, and `error`.
- **CSP header** (`src/csp.ts`): builds the strict `Content-Security-Policy: frame-ancestors` header so only approved host origins can embed the guest frame.

## Sign the frame in
The frame asks the host page for a token with `postMessage`, and asks again before the token expires or after a `401`. The host page gets the token from your backend:

```html
<iframe id="reporting" allow="microphone"></iframe> <!-- the microphone is for dictation -->
```

```ts
const iframe = document.querySelector<HTMLIFrameElement>("#reporting")!;

const stop = answerTokenRequests({
  frameOrigin: "https://reporting.example.hartren.com",
  frameWindow: () => iframe.contentWindow,
  fetchToken: async () => {
    const res = await fetch("/api/hartren-token", { method: "POST" }); // your own backend route
    if (res.status === 401) return null; // the user is signed out
    if (!res.ok) throw new Error("Token request failed"); // retried later
    return res.json(); // { accessToken, expiresIn }
  },
});
iframe.src = "https://reporting.example.hartren.com/embed/reporting"; // load the frame last
```

Your backend route calls `exchangeUserToken` and returns only `accessToken` and `expiresIn`, with a new token on each call. Take the user from your own login session, never from the request, or a caller could ask for another user's token.

## Run the mock demo
```bash
npm run example:iframe
```

## Two-frame embed (floating Assistant)
When you want the Assistant to float and drag outside the Reporting iframe bounds, mount `surface=reporting` and `surface=assistant` in separate iframes and connect them with `TwoFrameHostRelay` (in the host page) and `TwoFrameClient` (in each frame) from `@hartren/reporting-ui`. `TwoFrameHostRelay` verifies both `event.origin` and `event.source`, brokers a direct `MessageChannel` between frames (with automatic host-relay fallback and queueing), and exposes `isAllowedSource` for `@hartren/auth/frame` token handoff.

A runnable example is in [`two-frame/`](../two-frame): [try the Two-frame demo live](https://examples.hartren.com/?example=two-frame).
