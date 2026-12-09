"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { SignOutButton } from "@/components/sign-out-button";

type Bank = {
  pathway: string;
  bank_version: string;
  approval_status: string;
  content: { sourceText?: string; [key: string]: unknown } | string;
  created_at: string;
  updated_at: string;
};

const label = (value: string) => value.replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase());

export default function AssessmentBankReview() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [banks, setBanks] = useState<Bank[]>([]);
  const [selected, setSelected] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("all");

  const load = useCallback(async () => {
    const response = await fetch("/api/reviewers", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "reviewer_banks" }),
      cache: "no-store",
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(typeof data.error === "string" ? data.error : "Assessment banks could not be loaded.");
    setBanks(Array.isArray(data.banks) ? data.banks : []);
  }, []);

  useEffect(() => {
    let active = true;
    async function init() {
      try {
        const supabase = createClient();
        const { data, error: authError } = await supabase.auth.getUser();
        if (!active) return;
        if (authError || !data.user?.email_confirmed_at || !data.user.email) {
          router.replace("/login?next=%2Fadmin%2Fassessments");
          return;
        }
        setEmail(data.user.email);
        await load();
      } catch (err) {
        if (!active) return;
        const message = err instanceof Error ? err.message : "Reviewer access could not be verified.";
        setError(message);
      } finally {
        if (active) setLoading(false);
      }
    }
    void init();
    return () => { active = false; };
  }, [router, load]);

  const filtered = useMemo(() => banks.filter((bank) => {
    const matchesStatus = status === "all" || bank.approval_status === status;
    const matchesQuery = !query || (bank.pathway + " " + bank.bank_version).toLowerCase().includes(query.toLowerCase());
    return matchesStatus && matchesQuery;
  }), [banks, query, status]);
  const current = filtered.find((bank) => bank.pathway === selected) ?? filtered[0] ?? null;
  const source = current ? (typeof current.content === "string" ? current.content : current.content.sourceText || JSON.stringify(current.content, null, 2)) : "";

  if (loading) return <main className="page-shell"><p className="small-note">Verifying reviewer permissions…</p></main>;

  return (
    <main className="page-shell">
      <section className="page-hero" data-reveal>
        <span className="eyebrow">PRIVATE REVIEWER WORKSPACE</span>
        <h1>Assessment<br/><span className="gradient-text">bank register.</span></h1>
        <p>Signed in as {email}. This read-only register exposes source assessment material only to active reviewers.</p>
        <div className="page-actions"><Link href="/admin" className="button button-quiet">Admissions queue</Link><Link href="/" className="button button-quiet">Public website</Link><SignOutButton/></div>
      </section>

      <div className="notice-panel">
        <b>Review required — no bank is approved</b>
        <p>These are the source-bank drafts supplied for T4SC. Inspect question wording, marking guidance, route suitability, accessibility and mobile presentation. This screen does not approve a bank or open it to applicants. Approval remains blocked until the required independent review and pilot checks are recorded.</p>
      </div>

      {error && <p className="form-error" role="alert">{error}</p>}
      <section className="page-section">
        <div className="content-grid">
          <div className="content-card">
            <h2>Bank register ({banks.length})</h2>
            <label className="form-field"><span>Search pathway or version</span><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="e.g. AI-B v0.2"/></label>
            <label className="form-field"><span>Approval state</span><select value={status} onChange={(event) => setStatus(event.target.value)}><option value="all">All states</option><option value="draft_not_approved">Draft — not approved</option><option value="approved">Approved</option></select></label>
            <div className="small-note">{filtered.length} matching banks</div>
            {filtered.map((bank) => (
              <button key={bank.pathway} type="button" className="portal-lookup" style={{ width: "100%", textAlign: "left", marginTop: 10 }} onClick={() => setSelected(bank.pathway)}>
                <span className="section-kicker">{bank.bank_version}</span>
                <b>{bank.pathway}</b>
                <p>{label(bank.approval_status)}</p>
              </button>
            ))}
          </div>
          <div className="content-card">
            {!current && <p className="small-note">No assessment bank matches this filter.</p>}
            {current && <>
              <span className="section-kicker">{current.bank_version} · {label(current.approval_status)}</span>
              <h2>{current.pathway}</h2>
              <pre style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", fontFamily: "inherit", lineHeight: 1.65 }}>{source}</pre>
            </>}
          </div>
        </div>
      </section>
    </main>
  );
}
