import { useEffect, useState } from "react";
import { ApiModeProvider } from "./shared/apiMode.tsx";
import { TopBar } from "./shared/TopBar.tsx";
import { Gallery } from "./demos/Gallery.tsx";
import { resolveRoute } from "./route.ts";
import { InlineReactDemo } from "./demos/InlineReactDemo.tsx";
import { IframeDemo } from "./demos/IframeDemo.tsx";
import { TwoFrameDemo } from "./demos/TwoFrameDemo.tsx";
import { EmbedReporting } from "./demos/EmbedReporting.tsx";
import { WebComponentDemo } from "./demos/WebComponentDemo.tsx";
import { HeadlessDemo } from "./demos/HeadlessDemo.tsx";
import { ServerDeriveDemo } from "./demos/ServerDeriveDemo.tsx";
import { OhifDemo } from "./demos/OhifDemo.tsx";
import { TemplateBuilderDemo } from "./demos/TemplateBuilderDemo.tsx";
import { FhircastDemo } from "./demos/FhircastDemo.tsx";
import { Hl7OrdersDemo } from "./demos/Hl7OrdersDemo.tsx";
import { AssistantDemo } from "./demos/AssistantDemo.tsx";
import { DocumentExportDemo } from "./demos/DocumentExportDemo.tsx";
import { DicomSrExportDemo } from "./demos/DicomSrExportDemo.tsx";
import { DicomSrImportDemo } from "./demos/DicomSrImportDemo.tsx";
import { DicomSrFindingLinksDemo } from "./demos/DicomSrFindingLinksDemo.tsx";
import { ExternalImageAiDemo } from "./demos/ExternalImageAiDemo.tsx";

function useRoute(): { route: string; embed: boolean } {
  const read = () => resolveRoute(window.location);
  const [state, setState] = useState(read);
  useEffect(() => {
    const on = () => setState(read());
    window.addEventListener("hashchange", on);
    window.addEventListener("popstate", on);
    return () => {
      window.removeEventListener("hashchange", on);
      window.removeEventListener("popstate", on);
    };
  }, []);
  return state;
}

function Shell() {
  const { route, embed } = useRoute();
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [route]);

  if (route.startsWith("/embed/reporting")) return <EmbedReporting />;

  let page: JSX.Element;
  switch (route) {
    case "/inline-react":
      page = <InlineReactDemo />;
      break;
    case "/iframe":
      page = <IframeDemo />;
      break;
    case "/two-frame":
      page = <TwoFrameDemo />;
      break;
    case "/web-component":
      page = <WebComponentDemo />;
      break;
    case "/headless":
      page = <HeadlessDemo />;
      break;
    case "/server-derive":
      page = <ServerDeriveDemo />;
      break;
    case "/ohif":
      page = <OhifDemo />;
      break;
    case "/template-builder":
      page = <TemplateBuilderDemo />;
      break;
    case "/fhircast":
      page = <FhircastDemo />;
      break;
    case "/hl7-orders":
      page = <Hl7OrdersDemo />;
      break;
    case "/assistant":
      page = <AssistantDemo />;
      break;
    case "/document-export":
      page = <DocumentExportDemo />;
      break;
    case "/dicom-sr-export":
      page = <DicomSrExportDemo />;
      break;
    case "/dicom-sr-import":
      page = <DicomSrImportDemo />;
      break;
    case "/dicom-sr-finding-links":
      page = <DicomSrFindingLinksDemo />;
      break;
    case "/external-image-ai":
      page = <ExternalImageAiDemo />;
      break;
    default:
      page = <Gallery />;
  }

  return (
    <div className={embed ? "app embed" : "app"} data-embed={embed ? "1" : undefined}>
      {!embed && <TopBar route={route} />}
      <main>{page}</main>
    </div>
  );
}

export default function App() {
  return (
    <ApiModeProvider>
      <Shell />
    </ApiModeProvider>
  );
}
