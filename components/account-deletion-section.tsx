"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Trash2 } from "lucide-react";

export function AccountDeletionSection() {
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [completed, setCompleted] = useState(false);
  const [preservedApplications, setPreservedApplications] = useState(0);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || confirmation !== "DELETE" || !password) return;
    setBusy(true);
    setError("");

    try {
      const response = await fetch("/api/account/delete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password, confirmation }),
        cache: "no-store",
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || data.deleted !== true) {
        throw new Error(typeof data.error === "string" ? data.error : "The account could not be deleted.");
      }

      setPreservedApplications(typeof data.preservedApplicationCount === "number" ? data.preservedApplicationCount : 0);
      setPassword("");
      setConfirmation("");
      setCompleted(true);
      router.refresh();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "The account could not be deleted.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="notice-panel" style={{ marginTop: 35 }}>
      <span className="section-kicker">ACCOUNT MANAGEMENT</span>
      <h3>Delete your T4SC account</h3>
      {completed ? (
        <>
          <p role="status">Your sign-in account has been permanently deleted and this browser's session has been cleared.</p>
          {preservedApplications > 0 && (
            <p className="small-note">
              {preservedApplications} existing application record{preservedApplications === 1 ? " was" : "s were"} retained for admissions records and detached from the deleted login. A new account will not automatically regain access to them; contact a T4SC administrator if you need an existing application linked again.
            </p>
          )}
          <Link className="text-link" href="/applicant-access">Create a new T4SC account ↗</Link>
        </>
      ) : (
        <>
          <p>
            You can permanently remove your T4SC sign-in account and then register again. You must be signed in and verify the account's current password. If you have forgotten the password, recover access to the account first.
          </p>
          <p className="small-note">
            Submitted applications, assessment evidence and admissions records are retained for T4SC recordkeeping. They are detached from this login and will not automatically transfer to a new account. Reviewer notes and status history are retained with the former reviewer's email label. The last active admissions administrator cannot delete their account.
          </p>
          <details>
            <summary className="text-link">Open permanent account deletion</summary>
            <form className="auth-form" onSubmit={submit} style={{ marginTop: 16 }}>
              <label className="form-field" htmlFor="account-delete-password">
                <span>Current account password <i>Required</i></span>
                <input
                  id="account-delete-password"
                  type="password"
                  autoComplete="current-password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  required
                />
              </label>
              <label className="form-field" htmlFor="account-delete-confirmation">
                <span>Type DELETE to confirm <i>Required</i></span>
                <input
                  id="account-delete-confirmation"
                  type="text"
                  autoComplete="off"
                  value={confirmation}
                  onChange={(event) => setConfirmation(event.target.value)}
                  placeholder="DELETE"
                  required
                />
              </label>
              {error && <p className="form-error" role="alert">{error}</p>}
              <button className="button button-quiet" type="submit" disabled={busy || !password || confirmation !== "DELETE"}>
                <Trash2 size={15} /> {busy ? "Deleting account…" : "Permanently delete account"}
              </button>
            </form>
          </details>
        </>
      )}
    </section>
  );
}
