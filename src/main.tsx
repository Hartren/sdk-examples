import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App.tsx";
import "./styles.css";
import { installUnauthorizedWatch } from "./shared/liveSignInApp.tsx";

// Before any demo creates an API client, so a 401 on a signed-in token can refresh or ask to sign in again.
installUnauthorizedWatch();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
