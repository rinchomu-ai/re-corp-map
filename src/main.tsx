import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { HintsProvider } from "./components/Hints";
import { AuthProvider } from "./auth/auth";
import "./styles.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <AuthProvider>
      <HintsProvider>
        <App />
      </HintsProvider>
    </AuthProvider>
  </StrictMode>,
);
