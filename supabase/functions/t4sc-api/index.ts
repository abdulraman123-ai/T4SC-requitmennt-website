import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import { scoreAssessment } from "./_shared/assessment-scoring.ts";
import { hashAttemptToken, isResponsePayload, isResponseVersion } from "./_shared/attempt-security.ts";
import { validateApplicationV1 } from "./_shared/application-validation.ts";
import { isApplicationOwnedByUser } from "./_shared/application-owner.ts";
import { constantTimeEqual, sha256Hex } from "./_shared/proxy-security.ts";

const departments = ["AI & Machine Learning","Game Development","Full Stack Development & System Architecture","Cybersecurity & Systems Security"];
const levels = ["Beginner","Developing","Experienced","Advanced"];
const allowedPathways = ["general","department","practical"];
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }
});
function validEmail(value: unknown): value is string {
  return typeof value === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}
function validUuid(value: unknown): value is string {
  return typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}
async function ensureApplicationOwner(
  _db: ReturnType<typeof createClient>,
  application: { id: string; auth_user_id?: string | null },
  user: { id: string; email?: string | null },
  requestedEmail: string,
): Promise<boolean> {
  return isApplicationOwnedByUser(application, user, requestedEmail);
}

function receipt(data: { id: string; submitted_at: string; scoring_status: string }, pathway: string) {
  return {
    ok: true,
    receipt: { id: data.id, submittedAt: data.submitted_at, pathway },
    scoringStatus: data.scoring_status,
  };
}

Deno.serve(async (request: Request) => {
  if (request.method !== "POST") return json({ error: "Method not allowed." }, 405);
  const contentLength = Number(request.headers.get("content-length") || "0");
  if (contentLength > 250_000) return json({ error: "Request is too large." }, 413);
  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!supabaseUrl || !serviceRoleKey) return json({ error: "The private T4SC database connection is not ready." }, 503);
    const db = createClient(supabaseUrl, serviceRoleKey, { auth: { autoRefreshToken: false, persistSession: false } });
    const authorization = request.headers.get("authorization") || "";
    const bearerToken = authorization.match(/^Bearer\s+(.+)$/i)?.[1] || "";
    let authenticatedApplicant: { id: string; email?: string | null; email_confirmed_at?: string | null } | null = null;
    if (bearerToken && bearerToken !== serviceRoleKey) {
      const { data: authData, error: authError } = await db.auth.getUser(bearerToken);
      if (!authError && authData.user?.email_confirmed_at) {
        authenticatedApplicant = authData.user;
      }
    }

    const body = await request.json();

    const proxyProtectedAction =
      body.action === "applicant_signup" ||
      ["application_submit", "status_lookup", "assessment_submit", "attempt_start", "attempt_read", "attempt_save",
        "offer_respond", "community_access", "reviewer_banks", "reviewer_list", "reviewer_detail", "reviewer_add_note", "reviewer_set_status",
        "account_delete"].includes(body.action);

    if (proxyProtectedAction) {
      const suppliedProxySecret = request.headers.get("x-t4sc-api-proxy-secret") || "";
      if (suppliedProxySecret.length < 32) {
        return json({ error: "This request must use the authorised T4SC application server." }, 401);
      }
      const suppliedHash = await sha256Hex(suppliedProxySecret);
      const { data: proxySecret, error: proxySecretError } = await db.from("private_system_secrets")
        .select("secret_sha256")
        .eq("secret_name", "next_api_proxy")
        .maybeSingle();
      if (proxySecretError || !proxySecret || !constantTimeEqual(suppliedHash, proxySecret.secret_sha256)) {
        return json({ error: "This request must use the authorised T4SC application server." }, 401);
      }
    }


    if (body.action === "account_delete") {
      if (!authenticatedApplicant?.id || !authenticatedApplicant.email) {
        return json({ error: "Sign in to the account you want to delete." }, 401);
      }
      if (body.confirmation !== "DELETE") {
        return json({ error: "Type DELETE to confirm account removal." }, 400);
      }

      const userId = authenticatedApplicant.id;
      const email = authenticatedApplicant.email.trim().toLowerCase();

      const { data: membership, error: membershipError } = await db.from("reviewer_memberships")
        .select("role,is_active")
        .eq("user_id", userId)
        .maybeSingle();
      if (membershipError) {
        return json({ error: "Your T4SC permissions could not be checked. Please retry." }, 503);
      }

      const { data: ownedObjects, error: storageError } = await db.schema("storage")
        .from("objects")
        .select("id")
        .eq("owner_id", userId)
        .limit(1);
      if (storageError) {
        return json({ error: "Your uploaded files could not be checked. Contact T4SC support before deleting this account." }, 503);
      }
      if (ownedObjects && ownedObjects.length > 0) {
        return json({ error: "This account owns uploaded files. Contact T4SC support to transfer or remove those files before deleting the account." }, 409);
      }

      let adminMembershipDisabled = false;
      if (membership?.role === "admissions_admin" && membership.is_active === true) {
        const { error: disableError } = await db.from("reviewer_memberships")
          .update({ is_active: false })
          .eq("user_id", userId)
          .eq("role", "admissions_admin")
          .eq("is_active", true);
        if (disableError) {
          return json({ error: "Your administrator access could not be safely checked. Please retry." }, 503);
        }
        adminMembershipDisabled = true;

        const { count: remainingAdmins, error: adminCountError } = await db.from("reviewer_memberships")
          .select("user_id", { count: "exact", head: true })
          .eq("role", "admissions_admin")
          .eq("is_active", true);
        if (adminCountError || remainingAdmins === null) {
          await db.from("reviewer_memberships").update({ is_active: true }).eq("user_id", userId);
          return json({ error: "The remaining administrator count could not be verified. No account was deleted." }, 503);
        }
        if (remainingAdmins < 1) {
          await db.from("reviewer_memberships").update({ is_active: true }).eq("user_id", userId);
          return json({ error: "You cannot delete the last active T4SC administrator. Assign another active administrator first." }, 409);
        }
      }

      const restoreAdminMembership = async () => {
        if (adminMembershipDisabled) {
          await db.from("reviewer_memberships")
            .update({ is_active: true })
            .eq("user_id", userId)
            .eq("role", "admissions_admin");
        }
      };

      const [notesUpdate, historyUpdate, decisionUpdate] = await Promise.all([
        db.from("reviewer_notes")
          .update({ reviewer_email: email })
          .eq("reviewer_id", userId),
        db.from("reviewer_status_history")
          .update({ reviewer_email: email })
          .eq("reviewer_id", userId),
        db.from("admissions_decision_events")
          .update({ actor_email: email })
          .eq("actor_id", userId),
      ]);
      if (notesUpdate.error || historyUpdate.error || decisionUpdate.error) {
        await restoreAdminMembership();
        return json({ error: "Your reviewer history could not be preserved, so the account was not deleted." }, 503);
      }

      const { data: ownedApplications, error: applicationsQueryError } = await db.from("applications")
        .select("id")
        .eq("auth_user_id", userId);
      if (applicationsQueryError) {
        await restoreAdminMembership();
        return json({ error: "Your linked application records could not be checked. No account was deleted." }, 503);
      }

      const { error: detachError } = await db.from("applications")
        .update({ auth_user_id: null })
        .eq("auth_user_id", userId);
      if (detachError) {
        await restoreAdminMembership();
        return json({ error: "Your application records could not be safely preserved. No account was deleted." }, 503);
      }

      const { error: deleteError } = await db.auth.admin.deleteUser(userId);
      if (deleteError) {
        const applicationIds = (ownedApplications ?? []).map((application) => application.id);
        if (applicationIds.length > 0) {
          await db.from("applications").update({ auth_user_id: userId }).in("id", applicationIds);
        }
        await restoreAdminMembership();
        return json({ error: "Supabase could not delete this account. Your login has been kept; please retry or contact T4SC support." }, 503);
      }

      return json({
        deleted: true,
        preservedApplicationCount: ownedApplications?.length ?? 0,
      }, 200);
    }

    if (["reviewer_banks", "reviewer_list", "reviewer_detail", "reviewer_add_note", "reviewer_set_status", "reviewer_score_submission"].includes(body.action)) {
      if (!authenticatedApplicant) {
        return json({ error: "Sign in with an authorised T4SC reviewer account." }, 401);
      }

      const { data: membership, error: membershipError } = await db.from("reviewer_memberships")
        .select("role,is_active")
        .eq("user_id", authenticatedApplicant.id)
        .maybeSingle();
      if (membershipError) {
        return json({ error: "Reviewer permissions could not be checked. Please retry." }, 503);
      }
      if (!membership || membership.is_active !== true ||
          !["reviewer", "admissions_admin"].includes(membership.role)) {
        return json({ error: "Your T4SC account does not have reviewer access." }, 403);
      }

      if (body.action === "reviewer_banks") {
        if (membership.role !== "admissions_admin" && membership.role !== "reviewer") {
          return json({ error: "Your reviewer role cannot inspect assessment banks." }, 403);
        }
        const { data: banks, error } = await db.from("assessment_bank_content")
          .select("pathway,bank_version,approval_status,content,created_at,updated_at")
          .order("pathway", { ascending: true });
        if (error) return json({ error: "The assessment bank register could not be loaded." }, 503);
        return json({
          banks: (banks ?? []).map((bank) => {
            let content = bank.content;
            if (typeof content === "string") {
              try { content = JSON.parse(content); } catch { /* preserve source text exactly */ }
            }
            return { ...bank, content };
          }),
        });
      }

      if (body.action === "reviewer_list") {
        const { data: applications, error } = await db.from("applications")
          .select("id,reference,preferred_name,email,country,region,department,assessment_level,status,created_at,updated_at")
          .order("created_at", { ascending: false })
          .limit(200);
        if (error) return json({ error: "The reviewer application list could not be loaded." }, 503);
        return json({ applications: applications ?? [] });
      }

      const reference = typeof body.reference === "string" ? body.reference.trim().toUpperCase() : "";
      if (!reference || reference.length > 40) {
        return json({ error: "Enter a valid application reference." }, 400);
      }
      const { data: application, error: applicationError } = await db.from("applications")
        .select("id,reference,preferred_name,email,country,region,department,assessment_level,motivation,experience,why_department,problem_to_solve,tools_topics,weekly_availability,session_availability,session_details,device_access,internet_access,accessibility_needs,rules_accepted,honesty_accepted,privacy_accepted,status,created_at,updated_at")
        .eq("reference", reference)
        .maybeSingle();
      if (applicationError) return json({ error: "The application could not be loaded." }, 503);
      if (!application) return json({ error: "No application matches that reference." }, 404);

      if (body.action === "reviewer_detail") {
        const [submissionsResult, scoresResult, notesResult, historyResult] = await Promise.all([
          db.from("assessment_submissions")
            .select("pathway,level,answers,objective_score,objective_max,scoring_status,scoring_version,submitted_at")
            .eq("application_id", application.id)
            .order("submitted_at", { ascending: true }),
          db.from("assessment_score_records")
            .select("pathway,department,experience_route,score_status,raw_score,raw_maximum,weighted_score,weighted_maximum,criterion_scores,evidence,confidence,bank_version,rubric_version,evaluator_version,ruleset_version,failure_code,scored_at")
            .eq("application_id", application.id),
          db.from("reviewer_notes")
            .select("note,reviewer_id,reviewer_email,created_at")
            .eq("application_id", application.id)
            .order("created_at", { ascending: true }),
          db.from("reviewer_status_history")
            .select("previous_status,new_status,reviewer_id,reviewer_email,reason,created_at")
            .eq("application_id", application.id)
            .order("created_at", { ascending: true }),
        ]);
        if (submissionsResult.error || scoresResult.error || notesResult.error || historyResult.error) {
          return json({ error: "The application review evidence could not be loaded." }, 503);
        }
        return json({
          application,
          submissions: submissionsResult.data ?? [],
          scoreRecords: scoresResult.data ?? [],
          notes: notesResult.data ?? [],
          statusHistory: historyResult.data ?? [],
          reviewerRole: membership.role,
        });
      }

      if (body.action === "reviewer_score_submission") {
        const pathway = typeof body.pathway === "string" ? body.pathway.trim() : "";
        const rawScore = Number(body.rawScore);
        const rawMaximum = Number(body.rawMaximum);
        const evidence = typeof body.evidence === "string" ? body.evidence.trim() : "";
        if (!pathway || pathway.length > 160 || !Number.isFinite(rawScore) || !Number.isFinite(rawMaximum) || rawMaximum <= 0 || rawScore < 0 || rawScore > rawMaximum || evidence.length < 20 || evidence.length > 4000) {
          return json({ error: "Enter a valid score, maximum and at least 20 characters of evidence." }, 400);
        }
        const { data: submission, error: submissionError } = await db.from("assessment_submissions").select("id,pathway,level,application_id,submitted_at").eq("application_id", application.id).eq("pathway", pathway).maybeSingle();
        if (submissionError || !submission) return json({ error: "The submitted assessment could not be found." }, 404);
        const weightedScore = Math.round((rawScore / rawMaximum) * 10000) / 100;
        const now = new Date().toISOString();
        const { error: scoreError } = await db.from("assessment_score_records").upsert({
          application_id: application.id, pathway, department: application.department, experience_route: application.assessment_level,
          score_status: "reviewed", raw_score: rawScore, raw_maximum: rawMaximum, weighted_score: weightedScore, weighted_maximum: 100,
          criterion_scores: [], evidence: [{ type: "reviewer_rationale", text: evidence, reviewer_id: authenticatedApplicant.id, reviewer_email: authenticatedApplicant.email }],
          confidence: null, bank_version: null, rubric_version: "reviewer-marked-v1", evaluator_version: "human-review-v1",
          ruleset_version: "stage-score-v1", failure_code: null, scored_at: now, updated_at: now,
        }, { onConflict: "application_id,pathway" });
        if (scoreError) return json({ error: "The score could not be saved. No result was changed." }, 503);
        const { error: submissionUpdateError } = await db.from("assessment_submissions").update({ score: weightedScore, scoring_status: "reviewed_scored", scoring_version: "human-review-v1" }).eq("id", submission.id);
        if (submissionUpdateError) return json({ error: "The score was recorded, but the submission summary could not be refreshed. Reload the application before scoring again." }, 503);
        return json({ saved: true, pathway, rawScore, rawMaximum, weightedScore, scoredAt: now });
      }

      if (body.action === "reviewer_set_status") {
        if (membership.role !== "admissions_admin") {
          return json({ error: "Only an admissions administrator can update review status." }, 403);
        }
        const newStatus = typeof body.newStatus === "string" ? body.newStatus : "";
        const reason = typeof body.reason === "string" ? body.reason.trim() : "";
        const allowedReviewStatuses = ["needs_review", "general_screening", "department_assessment", "practical_task", "clarification", "under_review"];
        if (!allowedReviewStatuses.includes(newStatus) || !reason || reason.length > 1000) {
          return json({ error: "Choose a non-final review stage and provide a reason of up to 1,000 characters." }, 400);
        }
        const { data: statusResult, error: statusError } = await db.rpc("t4sc_update_application_review_status", {
          p_application_id: application.id,
          p_reviewer_id: authenticatedApplicant.id,
          p_new_status: newStatus,
          p_reason: reason,
        });
        if (statusError || !statusResult) {
          return json({ error: "The application status could not be updated. It may already be in a final or closed state." }, 409);
        }
        return json({ statusUpdate: statusResult }, 200);
      }

      const note = typeof body.note === "string" ? body.note.trim() : "";
      if (!note || note.length > 4000) {
        return json({ error: "Reviewer notes must contain between 1 and 4,000 characters." }, 400);
      }
      const { data: savedNote, error: noteError } = await db.from("reviewer_notes")
        .insert({ application_id: application.id, reviewer_id: authenticatedApplicant.id, note })
        .select("note,reviewer_id,created_at")
        .single();
      if (noteError || !savedNote) return json({ error: "The reviewer note could not be saved." }, 503);
      return json({ note: savedNote }, 201);
    }

    if (body.action === "applicant_signup") {
      const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
      const password = typeof body.password === "string" ? body.password : "";
      const signupIpHash = typeof body.signupIpHash === "string" ? body.signupIpHash : "";
      if (!validEmail(email) || email.length > 254) {
        return json({ error: "Enter a valid email address." }, 400);
      }
      if (password.length < 10 || password.length > 128) {
        return json({ error: "Your password must be at least 10 characters long." }, 400);
      }
      if (!/^[a-f0-9]{64}$/i.test(signupIpHash)) {
        return json({ error: "We could not validate this sign-up request. Please try again." }, 400);
      }

      const now = Date.now();
      const hourAgo = new Date(now - 60 * 60 * 1000).toISOString();
      const dayAgo = new Date(now - 24 * 60 * 60 * 1000).toISOString();
      await db.from("applicant_signup_attempts")
        .delete()
        .eq("ip_hash", signupIpHash)
        .lt("created_at", dayAgo);

      const [hourly, daily] = await Promise.all([
        db.from("applicant_signup_attempts").select("id", { count: "exact", head: true })
          .eq("ip_hash", signupIpHash).gte("created_at", hourAgo),
        db.from("applicant_signup_attempts").select("id", { count: "exact", head: true })
          .eq("ip_hash", signupIpHash).gte("created_at", dayAgo),
      ]);
      if (hourly.error || daily.error) {
        return json({ error: "Account creation is temporarily unavailable. Please try again." }, 503);
      }
      if ((hourly.count ?? 0) >= 5 || (daily.count ?? 0) >= 12) {
        return json({ error: "Too many sign-up attempts from this connection. Please try again later." }, 429);
      }

      const { error: rateRecordError } = await db.from("applicant_signup_attempts")
        .insert({ ip_hash: signupIpHash });
      if (rateRecordError) {
        return json({ error: "Account creation is temporarily unavailable. Please try again." }, 503);
      }

      const { error: createError } = await db.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
        user_metadata: { account_type: "applicant" },
      });
      if (createError) {
        const message = createError.message.toLowerCase();
        const alreadyExists = message.includes("already") || message.includes("registered") || message.includes("exists");
        return json({
          error: alreadyExists
            ? "An account for this email may already exist. Switch to Sign in."
            : "We could not create your account. Check your details and try again.",
        }, alreadyExists ? 409 : 400);
      }

      return json({ created: true }, 201);
    }

    if (body.action === "application_submit") {
      const newSchema = body.applicationSchemaVersion === "t4sc-application-v1";
      if (body.applicationSchemaVersion && !newSchema) {
        return json({ error: "This application form version is no longer supported. Refresh the page and try again." }, 400);
      }

      if (newSchema) {
        const validation = validateApplicationV1(body);
        if (!validation.ok) return json({ error: validation.error }, 400);
        const app = validation.value;
        if (!authenticatedApplicant || !authenticatedApplicant.email ||
            authenticatedApplicant.email.trim().toLowerCase() !== app.email) {
          return json({ error: "Sign in with the verified email address used in this application." }, 401);
        }

        const { data, error } = await db.from("applications").insert({
          auth_user_id: authenticatedApplicant?.id ?? null,
          full_name: app.preferredName,
          preferred_name: app.preferredName,
          email: app.email,
          country: app.country,
          region: app.region,
          department: app.primaryDepartment,
          secondary_interest: app.alternativeDepartment,
          why_department: null,
          assessment_level: app.experienceLevel,
          experience: app.experienceDescription,
          tools_topics: null,
          motivation: app.motivation,
          problem_to_solve: null,
          learning_goals: app.learningGoals,
          work_sample_url: app.workSampleUrl,
          weekly_availability: app.weeklyAvailability,
          session_availability: null,
          session_details: null,
          device_access: null,
          internet_access: null,
          alternative_contact: null,
          rules_accepted: true,
          honesty_accepted: true,
          privacy_accepted: true,
          accessibility_needs: app.accessibilityNeeds,
          application_schema_version: app.applicationSchemaVersion,
          declaration_version: app.declarationVersion,
          privacy_notice_version: app.privacyNoticeVersion,
          status: "submitted",
        }).select("id,reference").single();
        if (error) return json({ error: "We could not save your application. Please try again later." }, 503);
        const { data: cycle } = await db.from("admission_cycles").select("id").eq("status", "active").limit(1).maybeSingle();
        await db.from("application_admissions").upsert({
          application_id: data.id, cycle_id: cycle?.id ?? null, status: "application_received",
          primary_department: app.primaryDepartment, alternative_department: app.alternativeDepartment,
          active_department: app.primaryDepartment, experience_route: app.experienceLevel,
          ruleset_version: "t4sc-admissions-pass-70-v1", updated_at: new Date().toISOString(),
        }, { onConflict: "application_id" });
        return json({ reference: data.reference }, 201);
      }

      if (authenticatedApplicant &&
          (!authenticatedApplicant.email || typeof body.email !== "string" ||
           authenticatedApplicant.email.trim().toLowerCase() !== body.email.trim().toLowerCase())) {
        return json({ error: "Use the email address linked to your signed-in T4SC account." }, 403);
      }

      const legacyRequired = ["preferredName","email","country","region","primaryDepartment","whyDepartment","experienceLevel","triedBuilt","motivation","problemToSolve","weeklyAvailability","sessionAvailability","deviceAccess","internetAccess"];
      for (const field of legacyRequired) if (typeof body[field] !== "string" || !body[field].trim()) return json({ error: "Please complete all required fields." }, 400);
      if (!validEmail(body.email)) return json({ error: "Enter a valid email address." }, 400);
      if (!departments.includes(body.primaryDepartment) || !levels.includes(body.experienceLevel)) return json({ error: "Choose a valid department and experience level." }, 400);
      if (body.secondaryInterest && (!departments.includes(body.secondaryInterest) || body.secondaryInterest === body.primaryDepartment)) return json({ error: "Choose a different alternative department." }, 400);
      if (!body.rulesAccepted || !body.honestyAccepted || !body.privacyAccepted) return json({ error: "Please accept the community rules and honesty declaration." }, 400);
      const { data, error } = await db.from("applications").insert({
        auth_user_id: authenticatedApplicant.id,
        full_name: body.preferredName.trim(), preferred_name: body.preferredName.trim(),
        email: body.email.trim().toLowerCase(), country: body.country.trim(), region: body.region.trim(),
        alternative_contact: body.alternativeContact || null, department: body.primaryDepartment,
        secondary_interest: body.secondaryInterest || null, why_department: body.whyDepartment,
        assessment_level: body.experienceLevel, experience: body.triedBuilt, tools_topics: body.toolsTopics || null,
        motivation: body.motivation, problem_to_solve: body.problemToSolve,
        weekly_availability: body.weeklyAvailability, session_availability: body.sessionAvailability,
        session_details: body.sessionDetails || null, device_access: body.deviceAccess, internet_access: body.internetAccess,
        rules_accepted: true, honesty_accepted: true, privacy_accepted: true,
        accessibility_needs: body.accessibilityNeeds || null, status: "submitted",
        application_schema_version: "legacy-v2",
      }).select("reference").single();
      if (error) return json({ error: "We could not save your application. Please try again later." }, 503);
      return json({ reference: data.reference }, 201);
    }


    if (body.action === "community_access") {
      if (!authenticatedApplicant) {
        return json({ error: "Sign in with your verified applicant account to access the community." }, 401);
      }

      // Resolve the application from the verified Auth identity, never from a
      // client-supplied reference, email, application ID or status.
      const { data: ownedApplications, error: ownedApplicationsError } = await db.from("applications")
        .select("id")
        .eq("auth_user_id", authenticatedApplicant.id)
        .limit(100);
      if (ownedApplicationsError) {
        return json({ error: "We could not verify your T4SC membership. Please retry." }, 503);
      }
      const applicationIds = (ownedApplications ?? []).map((item: { id: string }) => item.id);
      if (applicationIds.length === 0) {
        return json({ error: "Community access is available only to applicants who have accepted a T4SC offer." }, 403);
      }

      const { data: admissionsResult, error: admissionsError } = await db.from("application_admissions")
        .select("application_id")
        .in("application_id", applicationIds)
        .in("status", ["admitted", "offer_accepted"]);
      if (admissionsError) {
        return json({ error: "We could not verify your admission result. Please retry." }, 503);
      }
      if (!(admissionsResult ?? []).length) {
        return json({ error: "Community access is available only after you pass the T4SC assessment." }, 403);
      }

      return json({ eligible: true });
    }

    if (body.action === "status_lookup") {
      if (typeof body.reference !== "string" || !validEmail(body.email)) return json({ error: "Enter your application reference and a valid email address." }, 400);
      if (authenticatedApplicant && authenticatedApplicant.email?.trim().toLowerCase() !== body.email.trim().toLowerCase()) {
        return json({ error: "Use the email address linked to your signed-in applicant account." }, 403);
      }
      const { data, error } = await db.from("applications").select("id,auth_user_id,reference,preferred_name,status,created_at,updated_at")
        .eq("reference", body.reference.trim().toUpperCase())
        .eq("email", body.email.trim().toLowerCase()).maybeSingle();
      if (error || !data) return json({ error: "We could not find an application matching those details." }, 404);

      let verifiedOwner = false;
      if (data.auth_user_id || authenticatedApplicant) {
        if (!authenticatedApplicant || !(await ensureApplicationOwner(db, data, authenticatedApplicant, body.email))) {
          return json({ error: "We could not find an application matching those details." }, 404);
        }
        verifiedOwner = true;
      }

      let admissions: Record<string, unknown> | null = null;
      let offer: Record<string, unknown> | null = null;
      if (verifiedOwner) {
        const [admissionsResult, offerResult, scoresResult] = await Promise.all([
          db.from("application_admissions")
            .select("status,active_department,reason_codes,ruleset_version,updated_at,primary_score_snapshot")
            .eq("application_id", data.id).maybeSingle(),
          db.from("admission_offers")
            .select("id,department,status,issued_at,expires_at,responded_at,resolved_at,notification_status")
            .eq("application_id", data.id).maybeSingle(),
          db.from("assessment_score_records")
            .select("pathway,weighted_score,weighted_maximum,score_status,scored_at")
            .eq("application_id", data.id),
        ]);
        if (admissionsResult.error || offerResult.error || scoresResult.error) {
          return json({ error: "We could not load your private admissions details. Please retry." }, 503);
        }
        admissions = admissionsResult.data ? {
          status: admissionsResult.data.status,
          activeDepartment: admissionsResult.data.active_department,
          reasonCodes: admissionsResult.data.reason_codes,
          rulesetVersion: admissionsResult.data.ruleset_version,
          updatedAt: admissionsResult.data.updated_at,
          scoreSnapshot: admissionsResult.data.primary_score_snapshot,
        } : null;
        offer = offerResult.data ? {
          id: offerResult.data.id,
          department: offerResult.data.department,
          status: offerResult.data.status,
          issuedAt: offerResult.data.issued_at,
          expiresAt: offerResult.data.expires_at,
          respondedAt: offerResult.data.responded_at,
          resolvedAt: offerResult.data.resolved_at,
          notificationStatus: offerResult.data.notification_status,
        } : null;
        var applicantScores = (scoresResult.data ?? []).map((row: { pathway: string; weighted_score: number; weighted_maximum: number; score_status: string; scored_at: string }) => ({
          pathway: row.pathway, score: Number(row.weighted_score), maximum: Number(row.weighted_maximum),
          status: row.score_status, scoredAt: row.scored_at,
        }));
      }

      return json({
        application: {
          reference: data.reference, preferred_name: data.preferred_name, status: data.status,
          created_at: data.created_at, updated_at: data.updated_at,
        },
        admissions,
        offer,
      });
    }

    if (body.action === "offer_respond") {
      if (typeof body.reference !== "string" || !validEmail(body.email) ||
          !validUuid(body.offerId) || !["accept","decline"].includes(body.response)) {
        return json({ error: "Offer response details are incomplete." }, 400);
      }
      if (!authenticatedApplicant ||
          authenticatedApplicant.email?.trim().toLowerCase() !== body.email.trim().toLowerCase()) {
        return json({ error: "Sign in with the verified applicant account linked to this offer." }, 403);
      }

      const { data: application, error: applicationError } = await db.from("applications")
        .select("id,auth_user_id")
        .eq("reference", body.reference.trim().toUpperCase())
        .eq("email", body.email.trim().toLowerCase()).maybeSingle();
      if (applicationError || !application) return json({ error: "We could not verify this application." }, 404);
      if (!(await ensureApplicationOwner(db, application, authenticatedApplicant, body.email))) {
        return json({ error: "We could not verify this application." }, 404);
      }

      const { data: offer, error: responseError } = await db.rpc("t4sc_respond_to_admission_offer", {
        p_offer_id: body.offerId,
        p_application_id: application.id,
        p_response: body.response,
      });
      if (responseError) {
        return json({ error: "We could not process this offer response. Refresh the portal to check its current status." }, 409);
      }
      const record = Array.isArray(offer) ? offer[0] : offer;
      if (!record || typeof record !== "object") {
        return json({ error: "The offer response could not be confirmed. Refresh the portal before trying again." }, 503);
      }

      const [{ data: admissionsState, error: stateError }, { data: currentApplication, error: currentApplicationError }] = await Promise.all([
        db.from("application_admissions").select("status,active_department,reason_codes,ruleset_version,updated_at")
          .eq("application_id", application.id).maybeSingle(),
        db.from("applications").select("status").eq("id", application.id).maybeSingle(),
      ]);
      if (stateError || currentApplicationError) {
        return json({ error: "Your offer response was recorded, but the latest status could not be loaded. Refresh the portal." }, 503);
      }

      return json({
        offer: {
          id: record.id, department: record.department, status: record.status,
          issuedAt: record.issued_at, expiresAt: record.expires_at,
          respondedAt: record.responded_at, resolvedAt: record.resolved_at,
        },
        admissions: admissionsState ? {
          status: admissionsState.status, activeDepartment: admissionsState.active_department,
          reasonCodes: admissionsState.reason_codes, rulesetVersion: admissionsState.ruleset_version,
          updatedAt: admissionsState.updated_at,
        } : null,
        applicationStatus: currentApplication?.status ?? null,
      });
    }

    
if (body.action === "attempt_start") {
      if (typeof body.reference !== "string" || !validEmail(body.email) ||
          !allowedPathways.includes(body.pathway) ||
          !validUuid(body.idempotencyKey) || !validUuid(body.attemptToken)) {
        return json({ error: "Assessment start details are incomplete." }, 400);
      }

      const { data: application, error: lookupError } = await db.from("applications")
        .select("id,reference,department,assessment_level,auth_user_id")
        .eq("reference", body.reference.trim().toUpperCase())
        .eq("email", body.email.trim().toLowerCase()).maybeSingle();
      if (lookupError || !application) return json({ error: "We could not verify this application. Check your reference and email." }, 404);
      if (body.attemptId !== undefined || body.attemptToken !== undefined) {
        if (!authenticatedApplicant || !(await ensureApplicationOwner(db, application, authenticatedApplicant, body.email))) {
          return json({ error: "Sign in with the verified account linked to this application." }, 403);
        }
      }

      const level = application.assessment_level;
      const department = application.department;
      if (!levels.includes(level) || !departments.includes(department)) return json({ error: "The application assessment route is not configured correctly." }, 409);
      if (body.pathway === "department" && body.department !== department) {
        return json({ error: "This assessment does not match the primary department on your application." }, 403);
      }

      const pathway = body.pathway === "department" ? "department: " + department : body.pathway;
      const { data: finalSubmission, error: submissionLookupError } = await db.from("assessment_submissions")
        .select("id").eq("application_id", application.id).eq("pathway", pathway).maybeSingle();
      if (submissionLookupError) return json({ error: "We could not verify whether this assessment was already submitted." }, 503);
      if (finalSubmission) return json({ error: "This assessment has already been submitted. Its official attempt is locked." }, 409);

      if (body.pathway === "department" || body.pathway === "practical") {
        const prerequisite = body.pathway === "department" ? "general" : "department: " + department;
        const { data: previous, error } = await db.from("assessment_submissions").select("id")
          .eq("application_id", application.id).eq("pathway", prerequisite).maybeSingle();
        if (error || !previous) return json({ error: "Complete the previous assessment before starting this component." }, 409);
      }

      const tokenHash = await hashAttemptToken(body.attemptToken);
      const { data: existing, error: existingError } = await db.from("assessment_attempts")
        .select("id,pathway,level,status,idempotency_key,attempt_token_hash,response,response_version,started_at,expires_at,last_saved_at,submitted_at")
        .eq("application_id", application.id).eq("pathway", pathway).maybeSingle();
      if (existingError) return json({ error: "We could not verify the assessment attempt. Please retry." }, 503);
      if (existing) {
        if (existing.idempotency_key === body.idempotencyKey && existing.attempt_token_hash === tokenHash) {
          return json({
            attempt: {
              id: existing.id, pathway: existing.pathway, level: existing.level, status: existing.status,
              response: existing.response, responseVersion: existing.response_version,
              startedAt: existing.started_at, expiresAt: existing.expires_at,
              lastSavedAt: existing.last_saved_at, submittedAt: existing.submitted_at,
            },
            repeatedRequest: true,
          }, 200);
        }
        return json({ error: "An official attempt already exists for this component. Resume it on the device where it was started, or contact T4SC support for a verified technical/accessibility issue." }, 409);
      }

      // New attempts may start only from an approved bank during an active admissions cycle.
      // Existing attempts are handled above so applicants can safely resume their saved work.
      const bankPathway = body.pathway === "department"
        ? "department:" + department
        : body.pathway === "practical"
          ? "practical:" + department + ":" + (level === "Advanced" ? "Experienced" : level)
          : body.pathway;
      const { data: approvedBank, error: bankError } = await db.from("assessment_bank_content")
        .select("bank_version")
        .eq("pathway", bankPathway)
        .eq("approval_status", "approved")
        .limit(1)
        .maybeSingle();
      if (bankError) {
        return json({ error: "The official assessment bank could not be checked. No attempt was started; please retry later." }, 503);
      }
      if (!approvedBank) {
        return json({ error: "The official assessment for this stage is still being finalized. Your application is saved, and no assessment attempt has been started." }, 409);
      }

      const { data: activeCycle, error: cycleError } = await db.from("admission_cycles")
        .select("id")
        .eq("status", "active")
        .limit(1)
        .maybeSingle();
      if (cycleError) {
        return json({ error: "The admissions schedule could not be checked. No attempt was started; please retry later." }, 503);
      }
      if (!activeCycle) {
        return json({ error: "The next T4SC admissions cycle has not opened yet. Your application is saved, and no assessment attempt has been started." }, 409);
      }

      const now = new Date().toISOString();
      const { data: attempt, error: insertError } = await db.from("assessment_attempts").insert({
        application_id: application.id,
        pathway,
        level,
        attempt_number: 1,
        status: "active",
        idempotency_key: body.idempotencyKey,
        attempt_token_hash: tokenHash,
        response: {},
        response_version: 0,
        started_at: now,
        expires_at: null,
      }).select("id,pathway,level,status,response,response_version,started_at,expires_at,last_saved_at,submitted_at").single();

      if (insertError) {
        if (insertError.code === "23505") {
          const { data: raced } = await db.from("assessment_attempts")
            .select("id,pathway,level,status,idempotency_key,attempt_token_hash,response,response_version,started_at,expires_at,last_saved_at,submitted_at")
            .eq("application_id", application.id).eq("pathway", pathway).maybeSingle();
          if (raced && raced.idempotency_key === body.idempotencyKey && raced.attempt_token_hash === tokenHash) {
            return json({
              attempt: {
                id: raced.id, pathway: raced.pathway, level: raced.level, status: raced.status,
                response: raced.response, responseVersion: raced.response_version,
                startedAt: raced.started_at, expiresAt: raced.expires_at,
                lastSavedAt: raced.last_saved_at, submittedAt: raced.submitted_at,
              },
              repeatedRequest: true,
            }, 200);
          }
          return json({ error: "An official attempt already exists for this component." }, 409);
        }
        return json({ error: "We could not create your assessment attempt. No attempt was started; please retry." }, 503);
      }

      return json({
        attempt: {
          id: attempt.id, pathway: attempt.pathway, level: attempt.level, status: attempt.status,
          response: attempt.response, responseVersion: attempt.response_version,
          startedAt: attempt.started_at, expiresAt: attempt.expires_at,
          lastSavedAt: attempt.last_saved_at, submittedAt: attempt.submitted_at,
        },
      }, 201);
    }

    if (body.action === "attempt_read" || body.action === "attempt_save") {
      if (typeof body.reference !== "string" || !validEmail(body.email) ||
          !validUuid(body.attemptId) || !validUuid(body.attemptToken)) {
        return json({ error: "Assessment attempt credentials are incomplete." }, 400);
      }

      const { data: application, error: lookupError } = await db.from("applications").select("id,auth_user_id")
        .eq("reference", body.reference.trim().toUpperCase())
        .eq("email", body.email.trim().toLowerCase()).maybeSingle();
      if (lookupError || !application) return json({ error: "We could not verify this application. Check your reference and email." }, 404);
      if (!authenticatedApplicant || !(await ensureApplicationOwner(db, application, authenticatedApplicant, body.email))) {
        return json({ error: "Sign in with the verified account linked to this application." }, 403);
      }

      const tokenHash = await hashAttemptToken(body.attemptToken);
      const { data: attempt, error: attemptError } = await db.from("assessment_attempts")
        .select("id,pathway,level,status,attempt_number,attempt_token_hash,response,response_version,started_at,expires_at,last_saved_at,submitted_at")
        .eq("id", body.attemptId).eq("application_id", application.id).maybeSingle();
      if (attemptError || !attempt || attempt.attempt_token_hash !== tokenHash) {
        return json({ error: "We could not verify this assessment attempt. Return to the applicant portal or contact T4SC support." }, 403);
      }

      if (body.action === "attempt_read") {
        return json({
          attempt: {
            id: attempt.id, pathway: attempt.pathway, level: attempt.level, status: attempt.status,
            attemptNumber: attempt.attempt_number, response: attempt.response,
            responseVersion: attempt.response_version, startedAt: attempt.started_at,
            expiresAt: attempt.expires_at, lastSavedAt: attempt.last_saved_at,
            submittedAt: attempt.submitted_at,
          },
        });
      }

      if (attempt.status !== "active") {
        return json({ error: "This assessment attempt is not active and cannot be changed." }, 409);
      }
      const { data: existingFinalSubmission, error: finalSubmissionError } = await db.from("assessment_submissions")
        .select("id").eq("application_id", application.id).eq("pathway", attempt.pathway).maybeSingle();
      if (finalSubmissionError) return json({ error: "We could not verify the final submission state. Retry after refreshing the attempt." }, 503);
      if (existingFinalSubmission) {
        const submittedAt = new Date().toISOString();
        await db.from("assessment_attempts").update({
          status: "submitted", submitted_at: submittedAt, updated_at: submittedAt,
        }).eq("id", attempt.id).eq("status", "active");
        return json({ error: "This assessment has already been submitted. The official attempt is locked." }, 409);
      }
      if (!isResponseVersion(body.responseVersion) || !isResponsePayload(body.response)) {
        return json({ error: "The response checkpoint is invalid or too large. Your previous confirmed save is unchanged." }, 400);
      }
      if (body.responseVersion <= attempt.response_version) {
        return json({
          saved: true, stale: true, responseVersion: attempt.response_version,
          lastSavedAt: attempt.last_saved_at, status: attempt.status,
        }, 200);
      }

      const savedAt = new Date().toISOString();
      const { data: saved, error: saveError } = await db.from("assessment_attempts")
        .update({
          response: body.response,
          response_version: body.responseVersion,
          last_saved_at: savedAt,
          updated_at: savedAt,
        })
        .eq("id", attempt.id)
        .eq("application_id", application.id)
        .eq("attempt_token_hash", tokenHash)
        .eq("status", "active")
        .lt("response_version", body.responseVersion)
        .select("response_version,last_saved_at,status")
        .maybeSingle();

      if (saveError) return json({ error: "We could not confirm that save. Your previous confirmed checkpoint remains available; please retry." }, 503);
      if (!saved) {
        const { data: latest, error: latestError } = await db.from("assessment_attempts")
          .select("response_version,last_saved_at,status")
          .eq("id", attempt.id).eq("application_id", application.id).maybeSingle();
        if (latestError || !latest || latest.status !== "active") {
          return json({ error: "The assessment state changed before this save could be confirmed. Reload the attempt state." }, 409);
        }
        if (latest.response_version >= body.responseVersion) {
          return json({ saved: true, stale: true, responseVersion: latest.response_version, lastSavedAt: latest.last_saved_at, status: latest.status }, 200);
        }
        return json({ error: "The save was not confirmed. Please retry." }, 503);
      }

      return json({
        saved: true, stale: false, responseVersion: saved.response_version,
        lastSavedAt: saved.last_saved_at, status: saved.status,
      }, 200);
    }

    if (body.action === "assessment_submit") {
      if (typeof body.reference !== "string" || !validEmail(body.email) ||
          !allowedPathways.includes(body.pathway) ||
          !body.answers || typeof body.answers !== "object" || Array.isArray(body.answers)) {
        return json({ error: "Assessment details are incomplete." }, 400);
      }
      if (body.idempotencyKey !== undefined && !validUuid(body.idempotencyKey)) {
        return json({ error: "Invalid submission reference. Refresh the assessment and try again." }, 400);
      }

      const { data: application, error: lookupError } = await db.from("applications")
        .select("id,reference,department,assessment_level,auth_user_id")
        .eq("reference", body.reference.trim().toUpperCase())
        .eq("email", body.email.trim().toLowerCase()).maybeSingle();
      if (lookupError || !application) return json({ error: "We could not verify this application. Check your reference and email." }, 404);
      if (!authenticatedApplicant || !(await ensureApplicationOwner(db, application, authenticatedApplicant, body.email))) {
        return json({ error: "Sign in with the verified account linked to this application." }, 403);
      }
      if (!validUuid(body.attemptId) || !validUuid(body.attemptToken)) {
        return json({ error: "An official assessment attempt is required before submitting answers." }, 400);
      }

      const level = application.assessment_level;
      const department = application.department;
      if (!levels.includes(level) || !departments.includes(department)) return json({ error: "The application assessment route is not configured correctly." }, 409);
      if (body.pathway === "department" && body.department !== department) {
        return json({ error: "This assessment does not match the primary department on your application." }, 403);
      }

      const pathway = body.pathway === "department" ? "department: " + department : body.pathway;
      const idempotencyKey = validUuid(body.idempotencyKey) ? body.idempotencyKey : null;

      let activeAttempt: { id: string; status: string; response: Record<string, unknown>; responseVersion: number } | null = null;
      if (body.attemptId !== undefined || body.attemptToken !== undefined) {
        if (!validUuid(body.attemptId) || !validUuid(body.attemptToken)) {
          return json({ error: "Assessment attempt credentials are incomplete." }, 400);
        }
        const tokenHash = await hashAttemptToken(body.attemptToken);
        const { data: attempt, error: attemptError } = await db.from("assessment_attempts")
          .select("id,pathway,status,attempt_token_hash,response,response_version")
          .eq("id", body.attemptId).eq("application_id", application.id).maybeSingle();
        if (attemptError || !attempt || attempt.attempt_token_hash !== tokenHash || attempt.pathway !== pathway) {
          return json({ error: "We could not verify this assessment attempt. Resume from the applicant portal or contact T4SC support." }, 403);
        }
        if (attempt.status !== "active" && attempt.status !== "submitted") {
          return json({ error: "This assessment attempt is not active and cannot be submitted." }, 409);
        }
        if (!attempt.response || typeof attempt.response !== "object" || Array.isArray(attempt.response) || attempt.response_version < 1) {
          return json({ error: "Save your latest answers and wait for the confirmed checkpoint before submitting." }, 409);
        }
        activeAttempt = {
          id: attempt.id,
          status: attempt.status,
          response: attempt.response as Record<string, unknown>,
          responseVersion: attempt.response_version,
        };
      }

      const { data: existing, error: existingError } = await db.from("assessment_submissions")
        .select("id,submitted_at,scoring_status,submission_idempotency_key")
        .eq("application_id", application.id).eq("pathway", pathway).maybeSingle();
      if (existingError) return json({ error: "We could not verify the assessment state. Please retry." }, 503);
      if (existing) {
        if (idempotencyKey && existing.submission_idempotency_key === idempotencyKey) {
          if (activeAttempt && activeAttempt.status === "active") {
            const submittedAt = new Date().toISOString();
            await db.from("assessment_attempts")
              .update({ status: "submitted", submitted_at: submittedAt, updated_at: submittedAt })
              .eq("id", activeAttempt.id).eq("status", "active");
          }
          return json({ ...receipt(existing, pathway), repeatedRequest: true }, 200);
        }
        return json({ error: "This assessment has already been submitted and the official attempt is locked. Contact T4SC support if a verified technical problem affected you." }, 409);
      }

      if (body.pathway === "department") {
        const { data: previous, error } = await db.from("assessment_submissions").select("id")
          .eq("application_id", application.id).eq("pathway", "general").maybeSingle();
        if (error || !previous) return json({ error: "Complete the common screening before opening the department assessment." }, 409);
      }
      if (body.pathway === "practical") {
        const { data: previous, error } = await db.from("assessment_submissions").select("id")
          .eq("application_id", application.id).eq("pathway", "department: " + department).maybeSingle();
        if (error || !previous) return json({ error: "Complete the primary-department assessment before submitting the practical task." }, 409);
      }

      if (activeAttempt?.status === "submitted" && !existing) {
        return json({ error: "This attempt is already submitted, but its submission receipt could not be found. Contact T4SC support." }, 409);
      }

      const submittedAnswers = activeAttempt ? activeAttempt.response : body.answers;

      let scored;
      try {
        scored = scoreAssessment(body.pathway === "department" ? "department:" + department : body.pathway, submittedAnswers);
      } catch {
        return json({ error: "Your answers could not be scored. Please check the required fields and submit again." }, 400);
      }
      if (!scored.maximum || scored.score < 0 || scored.score > scored.maximum) {
        return json({ error: "The assessment scoring configuration is invalid. Your answers have not been submitted." }, 503);
      }
      const scoringVersion = "t4sc-explainable-auto-rubric-v1";
      const bankPathwayForScore = body.pathway === "department" ? "department:" + department : body.pathway === "practical" ? "practical:" + department + ":" + (level === "Advanced" ? "Experienced" : level) : body.pathway;
      const { data: bankRecord } = await db.from("assessment_bank_content")
        .select("bank_version")
        .eq("pathway", bankPathwayForScore)
        .limit(1).maybeSingle();

      const { data: saved, error: insertError } = await db.from("assessment_submissions").insert({
        application_id: application.id,
        pathway,
        level,
        answers: submittedAnswers,
        score: scored.percentage,
        objective_score: scored.objectiveScore,
        objective_max: scored.objectiveMaximum,
        scoring_status: "auto_scored",
        scoring_version: scoringVersion,
        submission_idempotency_key: idempotencyKey,
      }).select("id,submitted_at,scoring_status").single();

      if (insertError) {
        if (insertError.code === "23505") {
          const { data: raced } = await db.from("assessment_submissions")
            .select("id,submitted_at,scoring_status,submission_idempotency_key")
            .eq("application_id", application.id).eq("pathway", pathway).maybeSingle();
          if (raced && idempotencyKey && raced.submission_idempotency_key === idempotencyKey) {
            if (activeAttempt && activeAttempt.status === "active") {
              const submittedAt = new Date().toISOString();
              await db.from("assessment_attempts")
                .update({ status: "submitted", submitted_at: submittedAt, updated_at: submittedAt })
                .eq("id", activeAttempt.id).eq("status", "active");
            }
            return json({ ...receipt(raced, pathway), repeatedRequest: true }, 200);
          }
          return json({ error: "This assessment has already been submitted and the official attempt is locked." }, 409);
        }
        return json({ error: "We could not confirm your submission. Your attempt was not marked as failed; please retry or contact T4SC support." }, 503);
      }

      const scoreRecord = {
        application_id: application.id,
        pathway: body.pathway === "practical" ? "practical:" + department + ":" + (level === "Advanced" ? "Experienced" : level) : pathway,
        department,
        experience_route: level,
        score_status: "scored",
        raw_score: scored.score,
        raw_maximum: scored.maximum,
        weighted_score: scored.percentage,
        weighted_maximum: 100,
        criterion_scores: scored.evidence,
        evidence: [{ source: "server_auto_rubric", objectiveScore: scored.objectiveScore, objectiveMaximum: scored.objectiveMaximum, rubricScore: scored.rubricScore, rubricMaximum: scored.rubricMaximum }],
        confidence: 0.85,
        bank_version: bankRecord?.bank_version ?? "current-screening-bank",
        rubric_version: scoringVersion,
        evaluator_version: scoringVersion,
        ruleset_version: "t4sc-admissions-pass-70-v1",
        scored_at: new Date().toISOString(),
      };
      const { error: scoreSaveError } = await db.from("assessment_score_records")
        .upsert(scoreRecord, { onConflict: "application_id,pathway" });
      if (scoreSaveError) {
        await db.from("assessment_submissions").update({ scoring_status: "score_save_failed" }).eq("id", saved.id);
        return json({ ...receipt(saved, pathway), warning: "Your submission was received, but the score could not be saved. Please refresh the portal shortly." }, 201);
      }

      if (activeAttempt && activeAttempt.status === "active") {
        const submittedAt = new Date().toISOString();
        const { error: attemptUpdateError } = await db.from("assessment_attempts")
          .update({ status: "submitted", submitted_at: submittedAt, updated_at: submittedAt })
          .eq("id", activeAttempt.id).eq("application_id", application.id).eq("status", "active");
        if (attemptUpdateError) {
          return json({
            ...receipt(saved, pathway),
            warning: "Your submission receipt was saved, but the attempt state could not be refreshed. Do not submit again; contact T4SC support.",
          }, 201);
        }
      }

      const nextStatus = body.pathway === "general" ? "department_assessment" :
        body.pathway === "department" ? "practical_task" : "under_review";
      // Progress only; no pass/fail or admission decision is made here.
      const { error: statusError } = await db.from("applications")
        .update({ status: nextStatus, updated_at: new Date().toISOString() })
        .eq("id", application.id);
      if (statusError) {
        return json({
          ...receipt(saved, pathway),
          warning: "Your assessment was safely received, but the application progress label could not be refreshed. Contact T4SC support if your dashboard does not update.",
        }, 201);
      }
      let admissionsResult = null;
      if (body.pathway === "practical") {
        const { data: stageScores, error: stageScoresError } = await db.from("assessment_score_records")
          .select("pathway,weighted_score")
          .eq("application_id", application.id);
        if (!stageScoresError && stageScores?.length >= 3) {
          const byPath = new Map(stageScores.map((row: { pathway: string; weighted_score: number }) => [row.pathway, Number(row.weighted_score)]));
          const general = byPath.get("general");
          const departmentScore = byPath.get("department: " + department);
          const practical = byPath.get("practical:" + department + ":" + (level === "Advanced" ? "Experienced" : level));
          if (general !== undefined && departmentScore !== undefined && practical !== undefined) {
            const overall = Math.round((general * 0.35) + (departmentScore * 0.25) + (practical * 0.4));
            const passed = overall >= 70 && general >= 50 && departmentScore >= 50 && practical >= 50;
            const nextAdmissionStatus = passed ? "admitted" : "not_selected";
            const { data: admissionRow } = await db.from("application_admissions")
              .update({
                status: nextAdmissionStatus,
                active_department: passed ? department : null,
                reason_codes: passed ? ["all_assessment_stages_passed"] : ["assessment_threshold_not_met"],
                primary_score_snapshot: { general, department: departmentScore, practical, overall, threshold: 70 },
                last_evaluated_at: new Date().toISOString(),
                updated_at: new Date().toISOString(),
              })
              .eq("application_id", application.id)
              .select("status,active_department")
              .maybeSingle();
            admissionsResult = { status: admissionRow?.status ?? nextAdmissionStatus, score: overall, passed, stages: { general, department: departmentScore, practical } };
            await db.from("applications").update({ status: passed ? "admitted" : "not_selected", updated_at: new Date().toISOString() }).eq("id", application.id);
          }
        }
      }
      return json({
        ...receipt(saved, pathway),
        nextStatus,
        scoring: { status: "scored", score: scored.score, maximum: scored.maximum, percentage: scored.percentage, objectiveScore: scored.objectiveScore, objectiveMaximum: scored.objectiveMaximum, rubricScore: scored.rubricScore, rubricMaximum: scored.rubricMaximum, criteria: scored.evidence },
        admissions: admissionsResult,
      }, 201);
    }
    return json({ error: "Unknown request action." }, 400);
  } catch {
    return json({ error: "Invalid request." }, 400);
  }
});
