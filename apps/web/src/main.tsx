import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import "./styles.css";

// The Electron shell opens the UI with ?shell=desktop (frameless window: drag region, insets).
if (new URLSearchParams(location.search).get("shell") === "desktop") {
  document.documentElement.classList.add("desktop");
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
