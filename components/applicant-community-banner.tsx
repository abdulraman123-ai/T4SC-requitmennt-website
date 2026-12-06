"use client";

import { useEffect, useState } from "react";
import { ArrowUpRight } from "lucide-react";
import { createClient } from "@/lib/supabase/client";

type BannerState = "hidden" | "ready" | "pending";

export function ApplicantCommunityBanner() {
  const [state, setState] = useState<BannerState>("hidden");

  useEffect(() => {
    let active = true;
    const supabase = createClient();

    async function refreshAccess() {
      try {
        const response = await fetch("/api/community-access?status=1", {
          method: "GET",
          cache: "no-store",
          credentials: "same-origin",
        });

        if (!active) return;
        if (!response.ok) {
          setState("hidden");
          return;
        }

        const data = await response.json();
        if (!active) return;
        if (data.eligible === true) {
          setState(data.available === true ? "ready" : "pending");
        } else {
          setState("hidden");
        }
      } catch {
        if (active) setState("hidden");
      }
    }

    void refreshAccess();
    const { data: { subscription } } = supabase.auth.onAuthStateChange(() => {
      void refreshAccess();
    });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, []);

  if (state === "hidden") return null;

  return (
    <aside className="notice-panel applicant-community-banner" role="region" aria-label="T4SC Telegram community access">
      <div>
        <b>{state === "ready" ? "Welcome to T4SC — your community access is ready." : "Welcome to T4SC — your offer is accepted."}</b>
        <p>
          {state === "ready"
            ? "Your private account is authorised to open the official Telegram community. Use the button to continue."
            : "Your admission is recorded. The Telegram invitation is being prepared by the team and will become available here when ready."}
        </p>
      </div>
      {state === "ready" && (
        <a className="button" href="/api/community-access">
          Open Telegram group <ArrowUpRight size={15} />
        </a>
      )}
    </aside>
  );
}
