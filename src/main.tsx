import React from "react";
import ReactDOM from "react-dom/client";
import { getCurrentWindow } from "@tauri-apps/api/window";
import App from "./App";
import ProcessListWindow from "./ProcessListWindow";

import { TrainerOverlay } from "./TrainerOverlay";

const overlay = getCurrentWindow().label === "trainer-overlay";
if (overlay) document.documentElement.classList.add("modx-overlay");
const isProcessList = getCurrentWindow().label === "process-list";

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    {overlay ? <TrainerOverlay /> : isProcessList ? <ProcessListWindow /> : <App />}
  </React.StrictMode>,
);
