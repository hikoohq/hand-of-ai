import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import {
  UiBridgeProvider,
  createShellUiBridge,
  isEmbeddedHash,
} from "@hikoo-core/ai-weaver-ui/react";
import { HandApp } from "./HandApp.js";

function syncEmbeddedClass(): void {
  document.documentElement.classList.toggle(
    "is-embedded",
    isEmbeddedHash(window.location.hash),
  );
}

syncEmbeddedClass();
window.addEventListener("hashchange", syncEmbeddedClass);

const host = document.getElementById("app");
if (host) {
  createRoot(host).render(
    <StrictMode>
      <UiBridgeProvider bridge={createShellUiBridge()}>
        <HandApp />
      </UiBridgeProvider>
    </StrictMode>,
  );
}
