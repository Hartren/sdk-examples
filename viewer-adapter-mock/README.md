# viewer-adapter-mock

> **▶ Try it live:** the canvas mini-viewer in the [Inline React demo](https://examples.hartren.com/?example=inline-react) is driven by this `ViewerAdapter` contract ([embed view](https://examples.hartren.com/?example=inline-react&embed=1)). Browse [all hosted demos](https://examples.hartren.com).
>
> This folder is reference code used by the demos and tests; it has no page of its own.

Reference `ViewerAdapter` implementation used by the examples and test harness.

## What it demonstrates
- Explicit `capabilities` flags (`measurements`, `focusMeasurement`, `captureImage`, `keyImages`, `launchContext`, `showImage`).
- De-identified `StudyContext` carrying identifiers only (`studyInstanceUid`, `accessionNumber`, `modality`, `description`, `bodyPart`) — never patient name, MRN, or birth date.
- Observable study, current image, and measurement subscriptions with clean unsubscribe functions.
- Synthetic study fixture (`SYNTHETIC_CHEST_CT`) safe for automated tests.
