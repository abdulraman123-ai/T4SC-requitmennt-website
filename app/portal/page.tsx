"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { ArrowUpRight, Search } from "lucide-react";
import { isOfferAcceptedForCommunity } from "@/lib/community-access";

const labels: Record<string, string> = {
  submitted: "Submitted",
  needs_review: "Needs review",
  general_screening: "General screening",
  department_assessment: "Department assessment",
  practical_task: "Practical task",
  clarification: "Clarification",
  under_review: "Under review",
  admitted: "Passed — admitted",
  conditional_foundation: "Conditional / Foundation",
  waitlisted: "Waitlisted",
  not_selected: "Not selected",
  withdrawn: "Withdrawn",
  onboarding: "Onboarding",
  active_member: "Active member",
};

export default function Portal() {
  const router = useRouter();
  const [verifiedEmail, setVerifiedEmail] = useState("");
  const [authLoading, setAuthLoading] = useState(true);
  const [reference, setReference] = useState("");
  const [status, setStatus] = useState<any>(null);
  const [admissions, setAdmissions] = useState<any>(null);
  const [offer, setOffer] = useState<any>(null);
  const [offerBusy, setOfferBusy] = useState(false);
  const [offerError, setOfferError] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [communityWelcome, setCommunityWelcome] = useState(false);

  useEffect(() => {
    let active = true;
    async function loadVerifiedEmail() {
      try {
        const supabase = createClient();
        const { data, error: userError } = await supabase.auth.getUser();
        if (!active) return;
        if (userError || !data.user?.email_confirmed_at || !data.user.email) {
          router.replace("/applicant-access?next=%2Fportal");
          return;
        }
        const normalized = data.user.email.trim().toLowerCase();
        setVerifiedEmail(normalized);
      } catch {
        if (active) router.replace("/applicant-access?next=%2Fportal");
      } finally {
        if (active) setAuthLoading(false);
      }
    }
    void loadVerifiedEmail();
    return () => { active = false; };
  }, [router]);

  useEffect(() => {
    if (!verifiedEmail) return;
    let active = true;
    async function checkCommunityEligibility() {
      try {
        const response = await fetch("/api/community-access?status=1", { cache: "no-store", credentials: "same-origin" });
        const data = await response.json();
        if (active && response.ok && data.eligible === true && data.available === true) setCommunityWelcome(true);
      } catch { /* Portal status lookup remains available if this check is unavailable. */ }
    }
    void checkCommunityEligibility();
    return () => { active = false; };
  }, [verifiedEmail]);

  async function check(e: React.FormEvent) {
    e.preventDefault();
    if (!verifiedEmail) {
      setError("Sign in with your applicant account to view your status.");
      return;
    }
    setBusy(true);
    setError("");
    setStatus(null);
    setAdmissions(null);
    setOffer(null);
    setOfferError("");

    try {
      const response = await fetch("/api/applications/status", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reference, email: verifiedEmail }),
        cache: "no-store",
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Unable to find your application.");

      setStatus(data.application);
      setAdmissions(data.admissions ?? null);
      setOffer(data.offer ?? null);
    } catch (lookupError) {
      setError(lookupError instanceof Error ? lookupError.message : "Status lookup failed.");
    } finally {
      setBusy(false);
    }
  }

  async function respondToOffer(response: "accept" | "decline") {
    if (!status || !offer || offer.status !== "offered") return;
    setOfferBusy(true);
    setOfferError("");
    try {
      const responseResult = await fetch("/api/offers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reference: status.reference, offerId: offer.id, response }),
        cache: "no-store",
      });
      const data = await responseResult.json();
      if (!responseResult.ok) throw new Error(data.error || "Your offer response could not be confirmed.");
      setOffer(data.offer ?? null);
      setAdmissions(data.admissions ?? null);
      if (data.applicationStatus) {
        setStatus((current: any) => current ? { ...current, status: data.applicationStatus, updated_at: new Date().toISOString() } : current);
      }
    } catch (err) {
      setOfferError(err instanceof Error ? err.message : "Your offer response could not be confirmed.");
    } finally {
      setOfferBusy(false);
    }
  }

  if (authLoading) return <main className="page-shell"><p className="small-note">Verifying your applicant account…</p></main>;

  return (
    <main className="page-shell">
      {communityWelcome && (
        <div role="dialog" aria-modal="true" aria-labelledby="community-welcome-title" style={{ position: "fixed", inset: 0, zIndex: 1000, display: "grid", placeItems: "center", padding: 20, background: "rgba(3, 8, 20, 0.78)", backdropFilter: "blur(8px)" }}>
          <section className="community-access-card" style={{ width: "min(100%, 520px)", padding: 32, position: "relative", background: "var(--panel, #101a2c)", border: "1px solid rgba(255,255,255,.16)", borderRadius: 20, boxShadow: "0 24px 80px rgba(0,0,0,.4)" }}>
            <button type="button" className="button button-quiet" aria-label="Close welcome message" onClick={() => setCommunityWelcome(false)} style={{ position: "absolute", top: 14, right: 14, minWidth: 40 }}>×</button>
            <span className="section-kicker">T4SC ADMISSION CONFIRMED</span>
            <h2 id="community-welcome-title">Welcome to T4SC!</h2>
            <p>Your admission is confirmed. You can now join the official T4SC Telegram community.</p>
            <a className="button" href="/api/community-access" rel="noopener noreferrer">Join T4SC on Telegram <ArrowUpRight size={15} /></a>
          </section>
        </div>
      )}
      <section className="page-hero" data-reveal>
        <span className="eyebrow">PRIVATE APPLICANT PORTAL</span>
        <h1>Your application.<br /><span className="gradient-text">Your progress.</span></h1>
        <p>Use the application reference and the email address you applied with. This lookup only shows your own application status — it does not expose answers, scores or reviewer notes.</p>
      </section>

      <form className="portal-lookup" onSubmit={check}>
        <label className="form-field">
          <span>Application reference <i>Required</i></span>
          <input value={reference} onChange={(event) => setReference(event.target.value)} placeholder="T4SC-XXXXXXXX" required />
        </label>
        <label className="form-field">
          <span>Application email <i>Required</i></span>
          <input type="email" value={verifiedEmail} disabled readOnly required />
        </label>
        <button className="button" disabled={busy}>
          {busy ? "Checking…" : "Check status"} <Search size={15} />
        </button>
      </form>

      {error && <p className="form-error" role="alert">{error}</p>}

      {status && (
        <section className="status-result" data-reveal>
          <span className="section-kicker">APPLICATION STATUS</span>
          <h2>{labels[status.status] ?? status.status}</h2>
          <p>Hello {status.preferred_name || "applicant"}, your application reference is <b>{status.reference}</b>.</p>
          <div className="status-date">Last updated: {new Date(status.updated_at || status.created_at).toLocaleString()}</div>
          {admissions && (
            <div className="notice-panel" style={{ marginTop: 18 }}>
              <b>Admissions result: {admissions.status === "admitted" ? "PASSED" : admissions.status === "not_selected" ? "NOT PASSED" : String(admissions.status).replaceAll("_", " ")}</b>
              {admissions.activeDepartment && <p>Department: {admissions.activeDepartment}</p>}
              {admissions.scoreSnapshot?.overall !== undefined && <p>Your overall score: <b>{admissions.scoreSnapshot.overall}/100</b></p>}
              {admissions.scoreSnapshot && <p className="small-note">Stage scores — Common: {admissions.scoreSnapshot.general ?? "—"}%; Department: {admissions.scoreSnapshot.department ?? "—"}%; Practical: {admissions.scoreSnapshot.practical ?? "—"}%.</p>}
              <p className="small-note">Your answers are scored automatically when each stage is submitted.</p>
            </div>
          )}
          {offer && (
            <div className="community-access-card" style={{ marginTop: 18 }}>
              <span className="section-kicker">FORMAL ADMISSION OFFER</span>
              <h3>{offer.status === "offered" ? "Your offer is ready" : offer.status === "accepted" ? "Offer accepted" : offer.status === "declined" ? "Offer declined" : "Offer expired"}</h3>
              <p>Department: <b>{offer.department}</b></p>
              <p>Issued: {new Date(offer.issuedAt).toLocaleString()} ({Intl.DateTimeFormat().resolvedOptions().timeZone})</p>
              
              {offer.status === "offered" ? (
                <>
                  <p>You can respond to this offer at any time. There is no 48-hour response deadline.</p>
                  <div className="page-actions">
                    <button type="button" className="button" disabled={offerBusy} onClick={() => void respondToOffer("accept")}>{offerBusy ? "Saving…" : "Accept offer"}</button>
                    <button type="button" className="button button-quiet" disabled={offerBusy} onClick={() => void respondToOffer("decline")}>Decline offer</button>
                  </div>
                  {offerError && <p className="form-error" role="alert">{offerError}</p>}
                </>
              ) : (
                <p className="small-note">The server has recorded this offer outcome. The response is locked and cannot be changed from this page.</p>
              )}
            </div>
          )}
          <p className="small-note">This status is private. The admissions team will communicate decisions through the contact route supplied in your application.</p>

          {(admissions?.status === "admitted" || isOfferAcceptedForCommunity(admissions?.status, offer?.status)) && (
            <div className="community-access-card">
              <span className="section-kicker">WELCOME TO T4SC</span>
              <h3>Welcome to T4SC</h3>
              <p>You passed the T4SC assessment. Your next step is to join the official Telegram community to access your department spaces and community announcements.</p>
              <p className="small-note">Your request to join may be reviewed by a T4SC administrator before access is granted.</p>
              <a className="button" href="/api/community-access" target="_blank" rel="noopener noreferrer">
                Join T4SC Community <ArrowUpRight size={15} />
              </a>
            </div>
          )}
        </section>
      )}

      <div className="notice-panel" style={{ marginTop: 35 }}>
        <b>Not applied yet?</b>
        <p>Read the admissions process before beginning your application.</p>
        <Link className="text-link" href="/admissions">Admissions information ↗</Link>
      </div>
    </main>
  );
}
