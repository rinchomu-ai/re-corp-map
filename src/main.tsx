import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { HintsProvider } from "./components/Hints";
import { AuthProvider } from "./auth/auth";
import { LoginGate } from "./auth/LoginGate";
import { QuotaProvider } from "./plan/quota";
import { OverridesProvider } from "./data/overrides";
import { FacilitiesProvider } from "./data/facilities";
import "./styles.css";
import { isTestVisit } from "./plan/testVisit";

isTestVisit(); // ?nocount=1 の印を、建物を開く前に付ける

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <AuthProvider>
      <LoginGate>
        <QuotaProvider>
          <FacilitiesProvider>
            <OverridesProvider>
              <HintsProvider>
                <App />
              </HintsProvider>
            </OverridesProvider>
          </FacilitiesProvider>
        </QuotaProvider>
      </LoginGate>
    </AuthProvider>
  </StrictMode>,
);
