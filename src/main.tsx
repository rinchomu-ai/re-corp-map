import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { HintsProvider } from "./components/Hints";
import { AuthProvider } from "./auth/auth";
import { LoginGate } from "./auth/LoginGate";
import { QuotaProvider } from "./plan/quota";
import { OverridesProvider } from "./data/overrides";
import "./styles.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <AuthProvider>
      <LoginGate>
        <QuotaProvider>
          <OverridesProvider>
            <HintsProvider>
              <App />
            </HintsProvider>
          </OverridesProvider>
        </QuotaProvider>
      </LoginGate>
    </AuthProvider>
  </StrictMode>,
);
