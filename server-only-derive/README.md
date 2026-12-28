# server-only-derive

> **▶ Try it live:** [https://examples.hartren.com/?example=server-derive](https://examples.hartren.com/?example=server-derive) · [embed view](https://examples.hartren.com/?example=server-derive&embed=1)
>
> The hosted browser demo walks through the token exchange and Derive call with the built-in mock and shows every request and response. The Node script in this folder is server-side and runs locally from the command line (see below).

Server-side Node 22.6+ script that:
1. Exchanges a server-only PAT for a short-lived user token via `POST /api/Token/user-exchange`: the PAT goes in the `Authorization: PAT <pat>` header, and the body is an RFC 8693 token exchange (`grant_type=urn:ietf:params:oauth:grant-type:token-exchange`, `subject_token=<external user id>`, `subject_token_type=urn:hartren:params:oauth:token-type:user-id`).
2. Creates a report in a session.
3. Adds your findings to the report with `POST /StructuredReport/StructuredReportItem`. Derive reads only `Finding` items stored on the report, so send each measurement as a finding too.
4. Calls `POST /StructuredReport/Derive` (`impression`, `recommendation`, or `friendlySummary`) — read-only, leaving the stored report unchanged.
5. Lets the host decide whether to record the derived result as a report item via `POST /StructuredReport/StructuredReportItem`.

## Run against the built-in mock
```bash
npm run example:derive
```

## Run against your Hartren sandbox tenant
From the repository root, copy `.env.example` to `.env`, set `HARTREN_API_URL`, `HARTREN_PAT`, `HARTREN_USER_ID`, and `HARTREN_SESSION_ID`, then run:
```bash
node --env-file=.env --experimental-strip-types server-only-derive/src/derive.ts
```

Each run creates a new report in that session. Without arguments the script uses synthetic sample findings. To send your own, add them at the end of the command, one quoted text per finding:
```bash
node --env-file=.env --experimental-strip-types server-only-derive/src/derive.ts "Large pleural effusion." "8 mm nodule in the right upper lobe."
```
