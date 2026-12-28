export type FhircastEventName =
  | "ImagingStudy-open"
  | "ImagingStudy-close"
  | "DiagnosticReport-open"
  | "DiagnosticReport-update"
  | "DiagnosticReport-close";

export interface DemoStudy {
  readonly studyUid: string;
  readonly accessionNumber: string;
  readonly patientId: string;
  readonly patientName: string;
  readonly modality: string;
  readonly description: string;
  readonly reportId: string;
  readonly initialFindings: string;
  /** Example text for a DiagnosticReport-update on this study. */
  readonly sampleNote: string;
}

/** A context entry carries either a full resource or a reference to one, such as "DiagnosticReport/RPT-4410". */
export type FhircastContextItem =
  | { readonly key: string; readonly resource: Record<string, unknown>; readonly reference?: undefined }
  | { readonly key: string; readonly reference: { readonly reference: string }; readonly resource?: undefined };

export interface FhircastEnvelope {
  readonly id: string;
  readonly timestamp: string;
  readonly event: {
    readonly "hub.topic": string;
    readonly "hub.event": FhircastEventName;
    /** The version the hub gave the open report. Only the hub makes versions, so it is left out when unknown. */
    readonly "context.versionId"?: string;
    readonly context: readonly FhircastContextItem[];
  };
}

export interface SyncedWorkspaceState {
  readonly subscribed: boolean;
  readonly hubId: string;
  readonly hubUrl: string;
  readonly topic: string;
  readonly eventCount: number;
  /** True after DiagnosticReport-open. Updates can only be sent for an open report. */
  readonly reportOpen: boolean;
  /** The hub's current version of the open report, or null when it is not known. */
  readonly contextVersionId: string | null;
  readonly activeStudy: DemoStudy | null;
  readonly reportFindings: readonly string[];
  /** Findings per study UID, so opening a study again keeps its updates. */
  readonly savedFindings: Readonly<Record<string, readonly string[]>>;
  readonly reportStatus: "idle" | "open" | "updated" | "closed";
  readonly events: readonly FhircastEnvelope[];
}

export interface SmartLaunchContext {
  readonly iss: string;
  readonly launch: string;
  readonly clientId: string;
  readonly scope: string;
  readonly redirectUri: string;
  readonly patientId: string;
  readonly studyUid: string;
  readonly launchId: string | null;
  readonly status: "idle" | "redeemed" | "refreshed" | "expired" | "ended";
  /** When the session ends (milliseconds since 1970), or null when the API gave no expiry time. */
  readonly expiresAt: number | null;
}

export const SAMPLE_STUDIES: readonly DemoStudy[] = [
  {
    studyUid: "1.2.826.0.1.3680043.10.511.3.4410",
    accessionNumber: "ACC-2026-4410",
    patientId: "PAT-DEMO-0192",
    patientName: "Demo, Alex (58M)",
    modality: "CT",
    description: "CT Chest with IV Contrast",
    reportId: "RPT-4410",
    initialFindings: "8 mm solid nodule in the right upper lobe (series 3, image 42). No pleural effusion.",
    sampleNote: "Measured 8.0 mm solid right upper lobe nodule (series 3, image 42).",
  },
  {
    studyUid: "1.2.826.0.1.3680043.10.511.3.4422",
    accessionNumber: "ACC-2026-4422",
    patientId: "PAT-DEMO-0318",
    patientName: "Demo, Jordan (44F)",
    modality: "MR",
    description: "MRI Brain without Contrast",
    reportId: "RPT-4422",
    initialFindings: "No acute intracranial hemorrhage, mass effect, or restricted diffusion.",
    sampleNote: "Ventricles and sulci are normal in size.",
  },
  {
    studyUid: "1.2.826.0.1.3680043.10.511.3.4439",
    accessionNumber: "ACC-2026-4439",
    patientId: "PAT-DEMO-0507",
    patientName: "Demo, Morgan (63F)",
    modality: "CT",
    description: "CT Abdomen and Pelvis with Contrast",
    reportId: "RPT-4439",
    initialFindings: "Simple 1.4 cm left renal cortical cyst. Liver, spleen, and pancreas unremarkable.",
    sampleNote: "Left renal cortical cyst measures 1.4 cm.",
  },
];

export function createInitialFhircastState(): SyncedWorkspaceState {
  return {
    subscribed: false,
    hubId: "hub-pacs-demo",
    hubUrl: "https://fhircast.example.org/hub",
    topic: "topic-workstation-01",
    eventCount: 0,
    reportOpen: false,
    contextVersionId: null,
    activeStudy: null,
    reportFindings: [],
    savedFindings: {},
    reportStatus: "idle",
    events: [],
  };
}

export function createInitialSmartContext(study: DemoStudy = SAMPLE_STUDIES[0]): SmartLaunchContext {
  return {
    iss: "https://ehr.example.org/fhir/r4",
    launch: "launch-ctx-demo-9841",
    clientId: "hartren-reporting-app",
    scope:
      "launch openid fhirUser fhircast/ImagingStudy-open.write fhircast/ImagingStudy-close.write " +
      "fhircast/DiagnosticReport-open.write fhircast/DiagnosticReport-update.write fhircast/DiagnosticReport-close.write",
    redirectUri: "https://reporting.example.org/smart/callback",
    patientId: study.patientId,
    studyUid: study.studyUid,
    launchId: null,
    status: "idle",
    expiresAt: null,
  };
}

/**
 * Builds an event in the FHIRcast STU3 format.
 * - Open and close events carry the full resources.
 * - DiagnosticReport-update names the open report by reference and carries the change in an "updates" transaction Bundle.
 *   Here the change is one new Observation with the note, so other content of the report is not replaced.
 */
export function buildFhircastEnvelope(params: {
  topic: string;
  event: FhircastEventName;
  study: DemoStudy;
  updateNote?: string;
  contextVersionId?: string | null;
  timestamp?: string;
  id?: string;
}): FhircastEnvelope {
  const { topic, event, study, updateNote, contextVersionId } = params;
  const patientRef = { reference: "Patient/" + study.patientId };
  const studyRef = { reference: "ImagingStudy/" + study.accessionNumber };

  const patient: FhircastContextItem = {
    key: "patient",
    resource: {
      resourceType: "Patient",
      id: study.patientId,
      identifier: [{ system: "urn:demo:mrn", value: study.patientId }],
    },
  };
  let context: FhircastContextItem[];

  if (event === "DiagnosticReport-update") {
    context = [
      { key: "report", reference: { reference: "DiagnosticReport/" + study.reportId } },
      { key: "patient", reference: patientRef },
      {
        key: "updates",
        resource: {
          resourceType: "Bundle",
          id: crypto.randomUUID(),
          type: "transaction",
          entry: [
            {
              request: { method: "PUT" },
              resource: {
                resourceType: "Observation",
                id: crypto.randomUUID(),
                status: "preliminary",
                category: [
                  { coding: [{ system: "http://terminology.hl7.org/CodeSystem/observation-category", code: "imaging", display: "Imaging" }] },
                ],
                code: { text: "Finding" },
                subject: patientRef,
                partOf: [studyRef],
                valueString: updateNote?.trim() ?? "",
              },
            },
          ],
        },
      },
    ];
  } else {
    context = [
      patient,
      {
        key: "study",
        resource: {
          resourceType: "ImagingStudy",
          id: study.accessionNumber,
          status: "available",
          subject: patientRef,
          identifier: [
            { system: "urn:dicom:uid", value: "urn:oid:" + study.studyUid },
            {
              type: { coding: [{ system: "http://terminology.hl7.org/CodeSystem/v2-0203", code: "ACSN" }] },
              system: "urn:demo:accession",
              value: study.accessionNumber,
            },
          ],
          description: study.description,
        },
      },
    ];
    if (event === "DiagnosticReport-open" || event === "DiagnosticReport-close") {
      context.unshift({
        key: "report",
        resource: {
          resourceType: "DiagnosticReport",
          id: study.reportId,
          status: "preliminary",
          code: { text: study.description },
          subject: patientRef,
          imagingStudy: [studyRef],
        },
      });
    }
  }

  return {
    id: params.id ?? crypto.randomUUID(),
    timestamp: params.timestamp ?? new Date().toISOString(),
    event: {
      "hub.topic": topic,
      "hub.event": event,
      ...(event === "DiagnosticReport-update" && contextVersionId ? { "context.versionId": contextVersionId } : {}),
      context,
    },
  };
}

/** The finding texts in the "updates" Bundle of a DiagnosticReport-update. */
export function findingsInUpdate(envelope: FhircastEnvelope): string[] {
  const bundle = envelope.event.context.find((c) => c.key === "updates")?.resource;
  const entries = Array.isArray(bundle?.entry) ? (bundle.entry as Array<{ resource?: Record<string, unknown> }>) : [];
  return entries.flatMap((e) =>
    e.resource?.resourceType === "Observation" && typeof e.resource.valueString === "string" && e.resource.valueString ? [e.resource.valueString] : []
  );
}

/** The state after unsubscribing: no open study or events. Findings stay, because a report belongs to its study, not to a topic. */
export function endSubscription(state: SyncedWorkspaceState): SyncedWorkspaceState {
  return { ...createInitialFhircastState(), savedFindings: state.savedFindings };
}

/** True when an update or close is not for the open study, so it must not change what is open. */
export function isForOtherStudy(state: SyncedWorkspaceState, eventName: FhircastEventName, study: DemoStudy): boolean {
  return !eventName.endsWith("-open") && state.activeStudy?.studyUid !== study.studyUid;
}

/** Applies an event the hub accepted. hubVersionId is the version the hub gave the report with this event, when known. */
export function applyFhircastEvent(
  state: SyncedWorkspaceState,
  envelope: FhircastEnvelope,
  study: DemoStudy,
  hubVersionId: string | null = null
): SyncedWorkspaceState {
  const eventName = envelope.event["hub.event"];
  const next = { ...state, eventCount: state.eventCount + 1, events: [envelope, ...state.events].slice(0, 30) };
  if (isForOtherStudy(state, eventName, study)) return next;

  const saved = state.savedFindings[study.studyUid] ?? [study.initialFindings];
  switch (eventName) {
    case "ImagingStudy-open": {
      const sameStudy = state.activeStudy?.studyUid === study.studyUid;
      return {
        ...next,
        activeStudy: study,
        reportFindings: saved,
        reportStatus: "open",
        reportOpen: sameStudy && state.reportOpen,
        contextVersionId: sameStudy ? state.contextVersionId : null,
      };
    }
    case "DiagnosticReport-open":
      return { ...next, activeStudy: study, reportFindings: saved, reportStatus: "open", reportOpen: true, contextVersionId: hubVersionId };
    case "DiagnosticReport-update": {
      const added = findingsInUpdate(envelope).filter((text) => !state.reportFindings.includes(text));
      const findings = [...state.reportFindings, ...added];
      return {
        ...next,
        reportFindings: findings,
        savedFindings: { ...state.savedFindings, [study.studyUid]: findings },
        reportStatus: "updated",
        contextVersionId: hubVersionId,
      };
    }
    case "DiagnosticReport-close":
      return { ...next, reportFindings: [], reportStatus: "closed", reportOpen: false, contextVersionId: null };
    case "ImagingStudy-close":
      return { ...next, activeStudy: null, reportFindings: [], reportStatus: "closed", reportOpen: false, contextVersionId: null };
  }
}
