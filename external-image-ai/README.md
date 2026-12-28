# external-image-ai

> **Research demonstration. Not for diagnosis or clinical use.**

Headless Node 22.6+ script that shows how a vendor backend pushes external image-AI candidates to Hartren:

1. Reads External AI JSON payloads (`samples/candidates-prior.json` and `samples/candidates-current.json` by default, or files given on the command line).
2. Sends each payload to `POST /api/external-ai/candidates` with `Authorization: Bearer <key>` and an `Idempotency-Key` header taken from the payload.
3. Prints the stored review state of every candidate. The API always stores candidates as `pending`; a reviewer accepts, edits, or rejects each one in Reporting.
4. Sends the same payload again to show that a retry with the same idempotency key returns the first batch (`deduplicated: true`).

The tenant is taken from the key. Use a key scoped to `external-ai:ingest`, keep it on your server, and never put it in browser code.

The browser demo of intake, prior comparison, reviewer actions, and the reviewer audit export is at [`?example=external-image-ai`](https://examples.hartren.com/?example=external-image-ai).

## Run against the built-in mock

```bash
npm run example:external-ai
```

## Run against your Hartren API

Set `HARTREN_API_URL` and `HARTREN_INGEST_TOKEN` in the environment, or copy `.env.example` to `.env` and load it with `--env-file`:

```bash
node --env-file=.env --experimental-strip-types external-image-ai/src/push-candidates.ts
node --experimental-strip-types external-image-ai/src/push-candidates.ts ./my-candidates.json
```

## Payload shape

```json
{
  "schemaVersion": "1.0",
  "studyInstanceUid": "2.25...",
  "idempotencyKey": "synthetic-image-ai-current-...",
  "timepoint": "current",
  "source": "ExternalAi",
  "provenance": { "modelName": "synthetic-phantom", "modelVersion": "0.1.0", "source": "ExternalAi" },
  "disclaimer": "Research demonstration. Not for diagnosis or clinical use.",
  "candidates": [
    {
      "candidateId": "current-L1",
      "tracking": { "trackingId": "L1", "trackingUniqueIdentifier": "2.25...", "timepoint": "current" },
      "provenance": { "modelName": "synthetic-phantom", "modelVersion": "0.1.0", "source": "ExternalAi" },
      "review": { "state": "pending" },
      "measurements": [
        { "name": "Long Axis", "value": 12.083046, "unit": "mm" },
        { "name": "SUVmax", "value": 5.6, "unit": "{SUVbw}g/ml" }
      ],
      "geometry": { "kind": "seg", "seriesInstanceUid": "2.25...", "sopInstanceUid": "2.25...", "segmentNumber": 4 },
      "location": { "findingSite": "Lung", "laterality": "Right" }
    }
  ]
}
```

The same candidates can also arrive as a DICOM SR TID 1500 Measurement Report, which the browser demo reads directly.
