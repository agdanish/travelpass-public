import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { I18nProvider } from "./i18n";
import "./styles.css";
import { Boundary, RootError } from "./shell/Boundary";
import { Shell } from "./shell/Shell";
import { ThemeProvider } from "./theme-provider";

const root = document.getElementById("root");
if (root) {
  createRoot(root).render(
    <StrictMode>
      <I18nProvider>
        <ThemeProvider>
          <Boundary resetKey="root" fallback={() => <RootError />}>
            <Shell />
          </Boundary>
        </ThemeProvider>
      </I18nProvider>
    </StrictMode>,
  );
}
