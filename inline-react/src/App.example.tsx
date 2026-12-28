/**
 * Reference React component showing how to mount ReportCreator and ReportingPanel inline.
 * Copy into a React 18 app with @hartren/reporting-ui and @hartren/assistant-js installed.
 * (@hartren/reporting-ui 0.2.2 asks for React ^18.2.0.)
 *
 * This shows the panel and its layout only. ReportCreator.init has no viewer adapter option, so
 * measurements from your viewer do not reach the report by themselves.
 */
// import React, { useEffect, useMemo, useState } from "react";
// import Assistant from "@hartren/assistant-js";
// import { ReportCreator, ReportingPanel, type ReportingUiConfig } from "@hartren/reporting-ui";
// import "@hartren/reporting-ui/style.css";
//
// export function InlineReportingApp({ apiBaseUrl, getAccessToken }: {
//   apiBaseUrl: string;
//   /** Must give a token. Throw when the user is not signed in. */
//   getAccessToken: () => Promise<string>;
// }) {
//   const [layout, setLayout] = useState<"collapsed" | "docked" | "expanded">("docked");
//   const panel = useMemo(() => new ReportingPanel({ initialLayout: "docked" }), []);
//   const controller = useMemo(() => {
//     const agent = new Assistant({ apiUrl: apiBaseUrl, getAccessToken });
//     const ctrl = new ReportCreator();
//     const appConfig: ReportingUiConfig = {
//       baseUrl: apiBaseUrl,
//       sessionStartMode: "resume",
//       allowSign: true,
//       readOnly: false,
//       hideBrand: false,
//     };
//     ctrl.init({
//       appConfig,
//       assistantAgent: agent,
//       getAccessToken,
//       panel,
//     });
//     return ctrl;
//   }, [apiBaseUrl, getAccessToken, panel]);
//
//   useEffect(() => panel.onLayoutChanged((e) => setLayout(e.layout)), [panel]);
//
//   return (
//     <div style={{ display: "flex", height: "100vh" }}>
//       <main style={{ flex: 1 }}>
//         <button onClick={() => panel.toggle()}>Toggle Reporting ({layout})</button>
//         <button onClick={() => panel.setLayout("expanded")}>Expand</button>
//       </main>
//       {layout !== "collapsed" && (
//         <aside style={{ width: layout === "expanded" ? 720 : 420 }}>
//           <controller.UI height="100%" />
//         </aside>
//       )}
//     </div>
//   );
// }
export {};
