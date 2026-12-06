"use client";

import { useEffect, useState } from "react";
import { Check, Download, X } from "lucide-react";

type InstallChoice = { outcome: "accepted" | "dismissed" };
type InstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<InstallChoice>;
};

export function SiteInstallButton() {
  const [promptEvent, setPromptEvent] = useState<InstallPromptEvent | null>(null);
  const [installed, setInstalled] = useState(false);
  const [showHelp, setShowHelp] = useState(false);
  const [isIOS, setIsIOS] = useState(false);

  useEffect(() => {
    const standalone = window.matchMedia("(display-mode: standalone)").matches ||
      (navigator as Navigator & { standalone?: boolean }).standalone === true;
    setInstalled(standalone);
    setIsIOS(/iphone|ipad|ipod/i.test(navigator.userAgent) && !standalone);

    const onBeforeInstallPrompt = (event: Event) => {
      event.preventDefault();
      setPromptEvent(event as InstallPromptEvent);
    };
    const onAppInstalled = () => {
      setInstalled(true);
      setPromptEvent(null);
      setShowHelp(false);
    };

    window.addEventListener("beforeinstallprompt", onBeforeInstallPrompt);
    window.addEventListener("appinstalled", onAppInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onBeforeInstallPrompt);
      window.removeEventListener("appinstalled", onAppInstalled);
    };
  }, []);

  async function installApp() {
    const webNavigator = navigator as Navigator & { install?: () => Promise<unknown> };
    if (webNavigator.install) {
      try {
        await webNavigator.install();
      } catch {
        setShowHelp(true);
      }
      return;
    }

    if (promptEvent) {
      const currentPrompt = promptEvent;
      setPromptEvent(null);
      try {
        await currentPrompt.prompt();
        const choice = await currentPrompt.userChoice;
        if (choice.outcome === "accepted") {
          setInstalled(true);
        } else {
          setShowHelp(true);
        }
      } catch {
        setShowHelp(true);
      }
      return;
    }

    setShowHelp(true);
  }

  return (
    <div className="site-install-wrap">
      <button
        type="button"
        className="button button-small site-install-button"
        onClick={() => void installApp()}
        disabled={installed}
        aria-label={installed ? "T4SC is already installed" : "Install T4SC on this device"}
        aria-expanded={showHelp}
      >
        {installed ? <Check size={15} /> : <Download size={15} />}
        <span className="install-label">{installed ? "Installed" : "Install"}</span>
      </button>
      {showHelp && (
        <div className="install-help" role="dialog" aria-label="Install T4SC instructions">
          <button
            type="button"
            className="install-help-close"
            onClick={() => setShowHelp(false)}
            aria-label="Close install instructions"
          >
            <X size={15} />
          </button>
          <strong>Install T4SC</strong>
          <p>
            {isIOS
              ? "In Safari, tap the Share button, choose Add to Home Screen, then tap Add."
              : "Open your browser menu and choose Install app or Add to Home screen. On desktop Chrome, look for Install T4SC in the address bar or browser menu."}
          </p>
        </div>
      )}
    </div>
  );
}
