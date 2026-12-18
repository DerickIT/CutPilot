// Kanvis Video Copyright (c) 2026 Kanvis Chen MIT License - https://opensource.org/licenses/MIT
import React, { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "../packages/ui/src/App.js";
import "../packages/ui/src/styles.css";
import { DesktopLauncher } from "./ui-launcher.js";

const root = document.getElementById("root");
if (!root) throw new Error("Kanvis Studio root element is missing.");

const launch = new URLSearchParams(window.location.search).get("desktop") === "1" && new URLSearchParams(window.location.search).get("project") !== "1";
createRoot(root).render(
  <StrictMode>{launch ? <DesktopLauncher /> : <App />}</StrictMode>,
);
