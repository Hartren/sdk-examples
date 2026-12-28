/**
 * Example OHIF 3.13 app configuration enabling Hartren Reporting and Assistant.
 * Never put a tenant PAT in browser configuration; use sign-in or host token handoff.
 */
window.config = {
  routerBasename: "/",
  extensions: [],
  modes: [],
  hartren: {
    apiUrl: "https://api.example.hartren.com/api",
    // Base URL for Template Builder and standalone Reporting links (defaults to https://www.hartren.com).
    webUrl: "https://www.hartren.com",
    // Optional: allowlist of parent host origins when OHIF runs inside an iframe.
    hostOrigins: ["https://host.example.org"],
    // Optional: 'resume' (default) reuses a study's latest session; 'new' starts a fresh session per open.
    sessionStartMode: "resume",
    // Optional: connect to the tenant's FHIRcast hub (default true).
    fhircast: true,
    // Optional: allow signing reports in this viewer (default true).
    allowSign: true,
    // Optional: named preset (e.g. "playground" sets sessionStartMode: "new", fhircast: false, allowSign: false).
    // preset: "playground",
    // Optional: desktop panel defaults.
    layout: {
      assistantPanelOpen: true,
      studiesPanelOpen: false,
    },
    // Optional: Reporting panel options.
    reporting: {
      measurementSync: true,
      showJumpBar: false,
    },
  },
  dataSources: [
    {
      namespace: "@ohif/extension-default.dataSourcesModule.dicomweb",
      sourceName: "dicomweb",
      configuration: {
        friendlyName: "Synthetic DICOMweb",
        name: "dicomweb",
        qidoRoot: "https://dicomweb.example.org/dicom-web",
        wadoRoot: "https://dicomweb.example.org/dicom-web",
        wadoUriRoot: "https://dicomweb.example.org/wado",
        qidoSupportsIncludeField: false,
        imageRendering: "wadors",
        thumbnailRendering: "wadors",
      },
    },
  ],
  defaultDataSourceName: "dicomweb",
};
