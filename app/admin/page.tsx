"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { SignOutButton } from "@/components/sign-out-button";

type Applicant = {
  id: string;
  reference: string;
  preferred_name: string;
  email: string;
  country: string;
  region?: string | null;
  department: string;
  assessment_level: string;
  status: string;
  created_at: string;
  updated_at: string;
};

type ReviewDetail = {
  application: Applicant & Record<string, unknown>;
  submissions: Array<Record<string, any>>;
  scoreRecords: Array<Record<string, any>>;
  notes: Array<Record<string, any>>;
  statusHistory: Array<Record<string, any>>;
  reviewerRole: string;
};

const stages = [
  "needs_review",
  "general_screening",
  "department_assessment",
  "practical_task",
  "clarification",
  "under_review",
];

const label = (value: string) => value.replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
const dateLabel = (value?: string) => value ? new Date(value).toLocaleString() : "—";


function ScoreSubmissionForm({ submission, saving, onSave }: { submission: Record<string, any>; saving: boolean; onSave: (pathway: string, rawScore: number, rawMaximum: number, evidence: string) => Promise<void> }) {
  const [rawScore, setRawScore] = useState(String(submission.objective_score ?? ""));
  const [rawMaximum, setRawMaximum] = useState(String(submission.objective_max ?? ""));
  const [evidence, setEvidence] = useState("");
  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const score = Number(rawScore), maximum = Number(rawMaximum);
    if (!Number.isFinite(score) || !Number.isFinite(maximum) || maximum <= 0 || score < 0 || score > maximum || evidence.trim().length < 20) return;
    await onSave(submission.pathway, score, maximum, evidence.trim());
    setEvidence("");
  }
  return (
    <form className="form-stack" onSubmit={submit}>
      <label className="form-field"><span>Reviewer score</span><input type="number" min="0" step="0.25" value={rawScore} onChange={(event) => setRawScore(event.target.value)} required/></label>
      <label className="form-field"><span>Maximum rubric marks</span><input type="number" min="0.25" step="0.25" value={rawMaximum} onChange={(event) => setRawMaximum(event.target.value)} required/></label>
      <label className="form-field"><span>Evidence and rubric rationale (minimum 20 characters)</span><textarea rows={3} maxLength={4000} value={evidence} onChange={(event) => setEvidence(event.target.value)} required/></label>
      <button className="button button-quiet" disabled={saving || !evidence.trim() || evidence.trim().length < 20}>{saving ? "Saving score…" : "Save reviewed score"}</button>
    </form>
  );
}

export default function Admin() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [accessDenied, setAccessDenied] = useState(false);
  const [applications, setApplications] = useState<Applicant[]>([]);
  const [selectedReference, setSelectedReference] = useState("");
  const [detail, setDetail] = useState<ReviewDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [note, setNote] = useState("");
  const [reason, setReason] = useState("");
  const [newStatus, setNewStatus] = useState("needs_review");
  const [saving, setSaving] = useState(false);
  const [scoringPathway, setScoringPathway] = useState("");
  const [notice, setNotice] = useState("");

  const postReviewer = useCallback(async (body: Record<string, unknown>) => {
    const response = await fetch("/api/reviewers", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      cache: "no-store",
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(typeof data.error === "string" ? data.error : "Reviewer action failed.");
    return data;
  }, []);

  const loadApplications = useCallback(async () => {
    const data = await postReviewer({ action: "reviewer_list" });
    setApplications(Array.isArray(data.applications) ? data.applications : []);
  }, [postReviewer]);

  const loadDetail = useCallback(async (reference: string) => {
    if (!reference) return;
    setDetailLoading(true);
    try {
      const data = await postReviewer({ action: "reviewer_detail", reference });
      setDetail(data as ReviewDetail);
      setNewStatus(data.application?.status && stages.includes(data.application.status) ? data.application.status : "needs_review");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Applicant details could not be loaded.");
    } finally {
      setDetailLoading(false);
    }
  }, [postReviewer]);

  useEffect(() => {
    let active = true;
    async function initialise() {
      try {
        const supabase = createClient();
        const { data, error: authError } = await supabase.auth.getUser();
        if (!active) return;
        if (authError || !data.user?.email_confirmed_at || !data.user.email) {
          router.replace("/login?next=%2Fadmin");
          return;
        }
        setEmail(data.user.email);
        await loadApplications();
      } catch (err) {
        if (!active) return;
        const message = err instanceof Error ? err.message : "Reviewer access could not be verified.";
        setError(message);
        if (/reviewer access|authorised|authorized/i.test(message)) setAccessDenied(true);
      } finally {
        if (active) setLoading(false);
      }
    }
    void initialise();
    return () => { active = false; };
  }, [router, loadApplications]);

  useEffect(() => {
    if (selectedReference) void loadDetail(selectedReference);
    else setDetail(null);
  }, [selectedReference, loadDetail]);

  async function saveScore(pathway: string, rawScore: number, rawMaximum: number, evidence: string) {
    if (!selectedReference) return;
    setScoringPathway(pathway);
    setError("");
    setNotice("");
    try {
      await postReviewer({ action: "reviewer_score_submission", reference: selectedReference, pathway, rawScore, rawMaximum, evidence });
      await loadDetail(selectedReference);
      setNotice("Assessment score saved. The applicant's score record is updated immediately.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "The assessment score could not be saved.");
    } finally {
      setScoringPathway("");
    }
  }

  async function saveNote(event: React.FormEvent) {
    event.preventDefault();
    if (!selectedReference || !note.trim()) return;
    setSaving(true);
    setError("");
    setNotice("");
    try {
      await postReviewer({ action: "reviewer_add_note", reference: selectedReference, note: note.trim() });
      setNote("");
      await loadDetail(selectedReference);
      setNotice("Reviewer note saved.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "The note could not be saved.");
    } finally {
      setSaving(false);
    }
  }

  async function updateStage(event: React.FormEvent) {
    event.preventDefault();
    if (!selectedReference || !reason.trim()) return;
    setSaving(true);
    setError("");
    setNotice("");
    try {
      await postReviewer({ action: "reviewer_set_status", reference: selectedReference, newStatus, reason: reason.trim() });
      setReason("");
      await Promise.all([loadApplications(), loadDetail(selectedReference)]);
      setNotice("Non-final review stage updated and recorded.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "The review stage could not be updated.");
    } finally {
      setSaving(false);
    }
  }

  if (loading) return <main className="page-shell"><p className="small-note">Verifying reviewer permissions…</p></main>;

  if (accessDenied) return (
    <main className="page-shell">
      <section className="page-hero"><span className="eyebrow">PRIVATE REVIEWER WORKSPACE</span><h1>Access<br/><span className="gradient-text">restricted.</span></h1><p>This account does not have an active T4SC reviewer role. Applicant information remains hidden.</p><div className="page-actions"><Link href="/" className="button button-quiet">Back to T4SC</Link><SignOutButton/></div></section>
    </main>
  );

  return (
    <main className="page-shell">
      <section className="page-hero" data-reveal>
        <span className="eyebrow">PRIVATE REVIEWER WORKSPACE</span>
        <h1>Admissions<br/><span className="gradient-text">review queue.</span></h1>
        <p>Signed in as {email}. Access is checked by the server against the active reviewer-membership table on every request.</p>
        <div className="page-actions"><Link href="/admin/assessments" className="button button-quiet">Assessment bank review</Link><Link href="/" className="button button-quiet">Public website</Link><SignOutButton/></div>
      </section>

      <div className="notice-panel">
        <b>Admissions decisions remain locked</b>
        <p>Assessment banks are still drafts and the scoring evaluator has not passed independent calibration. This workspace supports evidence review and non-final progress notes only. It cannot issue Pass, Potential, Not passed, formal offers or Telegram access.</p>
      </div>

      {error && <p className="form-error" role="alert">{error}</p>}
      {notice && <p className="small-note" role="status">{notice}</p>}

      <section className="page-section">
        <h2>Applications ({applications.length})</h2>
        <div className="content-grid">
          <div className="content-card">
            {applications.length === 0 && <p className="small-note">No applications are currently available to this reviewer.</p>}
            {applications.map((application) => (
              <button key={application.id} type="button" className="portal-lookup" style={{ width: "100%", textAlign: "left", marginBottom: 10 }} onClick={() => setSelectedReference(application.reference)}>
                <span className="section-kicker">{application.reference}</span>
                <b>{application.preferred_name}</b>
                <p>{application.department} · {application.assessment_level}</p>
                <span className="small-note">{label(application.status)} · {dateLabel(application.created_at)}</span>
              </button>
            ))}
          </div>

          <div className="content-card">
            {!selectedReference && <p className="small-note">Select an application to inspect its submitted evidence, scoring state, notes and status history.</p>}
            {detailLoading && <p className="small-note">Loading application evidence…</p>}
            {detail && (
              <div>
                <span className="section-kicker">{detail.application.reference}</span>
                <h2>{detail.application.preferred_name}</h2>
                <p>{detail.application.email}</p>
                <p>{detail.application.country}{detail.application.region ? " · " + detail.application.region : ""}</p>
                <p><b>{detail.application.department}</b> · {detail.application.assessment_level}</p>
                <p>Current stage: <b>{label(detail.application.status)}</b></p>
                <p className="small-note">Created {dateLabel(detail.application.created_at)} · Updated {dateLabel(detail.application.updated_at)}</p>

                <h3>Assessment submissions</h3>
                {detail.submissions.length === 0 && <p className="small-note">No assessment submissions.</p>}
                {detail.submissions.map((submission, index) => (
                  <div className="notice-panel" key={submission.id || submission.pathway || index}>
                    <b>{label(submission.pathway || "assessment")}</b>
                    <p>Scoring state: {label(submission.scoring_status || "pending")}</p>
                    <p>Objective sample score: {submission.objective_score ?? "—"} / {submission.objective_max ?? "—"}</p>
                    <p className="small-note">Submitted {dateLabel(submission.submitted_at)}</p>
                    <details><summary>View submitted response</summary><pre style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{JSON.stringify(submission.answers, null, 2)}</pre></details>
                  </div>
                ))}

                <h3>Validated score records</h3>
                {detail.scoreRecords.length === 0 && <p className="small-note">No validated score records. Objective-only sample marks are not final scores.</p>}
                {detail.scoreRecords.map((score, index) => (
                  <div className="notice-panel" key={score.id || score.pathway || index}>
                    <b>{label(score.pathway || "score")}: {label(score.score_status || "pending")}</b>
                    <p>Weighted score: {score.weighted_score ?? "Not available"} / {score.weighted_maximum ?? 100}</p>
                    <p className="small-note">Bank {score.bank_version || "—"} · Rubric {score.rubric_version || "—"} · Evaluator {score.evaluator_version || "—"}</p>
                    {score.failure_code && <p>Review reason: {label(score.failure_code)}</p>}
                  </div>
                ))}

                <h3>Reviewer notes</h3>
                {detail.notes.length === 0 && <p className="small-note">No notes recorded.</p>}
                {detail.notes.map((entry, index) => (
                  <div className="notice-panel" key={entry.id || entry.created_at || index}>
                    <p>{entry.note}</p><p className="small-note">{entry.reviewer_email || "Reviewer"} · {dateLabel(entry.created_at)}</p>
                  </div>
                ))}
                <form className="form-stack" onSubmit={saveNote}>
                  <label className="form-field"><span>Add an internal note</span><textarea rows={3} value={note} onChange={(event) => setNote(event.target.value)} maxLength={4000} required/></label>
                  <button className="button" disabled={saving || !note.trim()}>{saving ? "Saving…" : "Save internal note"}</button>
                </form>

                {detail.reviewerRole === "admissions_admin" && (
                  <form className="form-stack" onSubmit={updateStage}>
                    <h3>Non-final progress status</h3>
                    <label className="form-field"><span>Review stage</span><select value={newStatus} onChange={(event) => setNewStatus(event.target.value)}>{stages.map((stage) => <option key={stage} value={stage}>{label(stage)}</option>)}</select></label>
                    <label className="form-field"><span>Reason for change</span><textarea rows={2} value={reason} onChange={(event) => setReason(event.target.value)} maxLength={1000} required/></label>
                    <button className="button button-quiet" disabled={saving || !reason.trim()}>{saving ? "Updating…" : "Record progress status"}</button>
                  </form>
                )}
              </div>
            )}
          </div>
        </div>
      </section>
    </main>
  );
}
