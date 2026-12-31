import React from "react";
import { createRoot } from "react-dom/client";
import Root from "./Root.jsx";
import Crash from "./components/Crash.jsx";

createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <Crash>
      <Root />
    </Crash>
  </React.StrictMode>
);
