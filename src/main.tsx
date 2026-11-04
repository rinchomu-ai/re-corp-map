import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { HintsProvider } from "./components/Hints";
import "./styles.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <HintsProvider>
      <App />
    </HintsProvider>
  </StrictMode>,
);
