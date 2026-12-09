# T4SC admissions and application system — implementation status

**Specification basis:** T4SC AI Developer Execution Pack v1.0, 27 November 2026  
**Scoring ruleset:** `t4sc-2026-11-27-draft-1` — draft only; numeric thresholds are not approved for live decisions  
**Application schema:** `t4sc-application-v1`  
**Legacy assessment-key version:** `legacy-ui-sample-v0`  
**Git branch:** `feat/admissions-scoring-core-draft`  
**Pull request:** https://github.com/abdulraman123-ai/T4SC-requitmennt-website/pull/1  
**Current state:** Partial implementation. Do not use for a live recruitment cohort yet.

## Implemented

### 1. Application wizard and server validation

The feature-branch application wizard now follows the approved application field structure:

- Required email address, name to use, country, primary department, different alternative department, experience route, motivation, learning/goals response, weekly availability, and three separate declarations.
- Optional city/region; experience/project description (maximum 150 words); one HTTPS work-sample URL (maximum 2,048 characters); and an accessibility/support request (maximum 500 characters).
- Motivation: 50–150 words. Learning/goals: 30–120 words.
- Weekly availability: Less than 2 hours; 2–4 hours; 5–7 hours; 8 or more hours; Not sure yet.
- Experience routes for new applications: Beginner, Developing, Experienced.
- No initial file upload, precise home address, full date of birth, ID document, school name, diagnosis or mandatory portfolio.
- Smartphone is the standard applicant device; computer use is optional.

The form saves a local draft and shows live word/character counts. The server validates the same constraints in `supabase/functions/t4sc-api/_shared/application-validation.ts`, stores `application_schema_version`, `declaration_version` and `privacy_notice_version`, and never fetches an applicant-provided URL. The previous production form remains supported by a separate legacy API path while this branch is being reviewed.

**Important:** the new application v1 path requires a verified Supabase Auth session and binds the application to `auth_user_id`. The passwordless magic-link route is on this branch. The production Auth Site URL/redirect allow-list still needs dashboard configuration and end-to-end verification. The legacy production form remains compatible until the branch is released.

### 2. Versioned scoring model — draft only

`lib/admissions/scoring.ts` implements the current four-component weighting arithmetic:

| Component | Raw maximum | Weighted maximum |
| --- | ---: | ---: |
| Common Reasoning | 12 | 15 |
| Department Assessment | 20 | 25 |
| Learning Potential | 20 | 20 |
| Practical Assessment | 40 | 40 |
| **Total** | **92** | **100** |

Each weighted contribution uses raw score / raw maximum × weighted maximum. Full precision is retained internally. Missing marks remain null; the total is unavailable until all four component marks exist. Invalid and out-of-range marks are rejected.

Candidate initial/final qualification thresholds exist only as proposed prototype values for unit tests. The admissions source pack explicitly leaves numeric cutoffs and route calibration unresolved pending pilot evidence. They are not approved rules:
- `ADMISSIONS_RULESET_STATUS = "draft-not-for-production"`
- `LIVE_ADMISSIONS_DECISIONS_ENABLED = false`
- No production applicant API or Edge Function uses this module to issue an admission decision.

The four-component arithmetic is a prototype only; do not display its total as an official final score until the complete bank, evaluator and weights have been validated. Automated written/practical evaluator outputs must be validated against independently marked reference samples before a live admissions decision is enabled.

### 3. Objective assessment scoring and final submission protection

Migration `0004_assessment_submission_security` is applied. The deployed Edge Function retrieves objective answer keys from `public.assessment_answer_keys` using the stored application department and experience route, then calculates objective marks server-side.

The answer-key table contains 42 entries for simplified legacy UI samples: six Common Reasoning questions and three questions for each of 12 department/route combinations. Rows are tagged `legacy-ui-sample-v0` and are not the official assessment bank.

The private `assessment_bank_content` table now contains 26 source-bank records: CR-A v0.2, LP-A v0.1, all 12 department routes and all 12 practical routes. Every record remains `draft_not_approved`; source text records `applicantExposure = blocked_until_approval`. The content exists in the database but is not approved for applicant exposure or live scoring. Do not market the legacy mini-screens as the official examination.

The database enforces one final submission per application/component using a unique index. Idempotency keys allow a retry after a lost HTTP response to return the existing receipt. A missing answer key or scoring/evaluation issue becomes technical review/pending, not an invented zero. The overall weighted admission score is not produced. Six submissions are tagged objective-only legacy samples and one remains pending rubric scoring; none is a valid final score out of 100.

### 4. Server-owned attempts and autosave

Migration `0005_assessment_attempts` is applied. The deployed Edge Function provides:
- `attempt_start`: creates one official attempt after the applicant presses Start and records the server start time.
- `attempt_read`: checks the application and bearer token, then returns the attempt and its latest confirmed checkpoint.
- `attempt_save`: records a versioned response checkpoint and server confirmation time. Stale versions cannot overwrite newer saves.

The browser generates a random UUID bearer token; only its SHA-256 hash is stored in Supabase. The applicant screens for Common Reasoning, department and practical stages are connected to the attempt API. They include Start/Resume, 10-second checkpoint saves after changes, local checkpoint recovery, visible Saving/Saved/Not confirmed states, explicit save-on-navigation/final-submit and final submission tied to the official attempt.

The attempt table has RLS enabled, and browser roles have no table grants. The server owns the attempt start and save timestamps. `expires_at` currently remains null because a final per-component time-limit policy has not been configured. Controlled technical/accessibility reopening is not yet implemented.

The deployed `t4sc-api` function now allows an existing attempt to be resumed, but blocks creation of any new attempt unless the matching assessment bank is approved and an admissions cycle is active. Assessment submission also requires a verified applicant account and official attempt credentials.

### 5. Experience-route name

New applications use Beginner, Developing and Experienced. Migration `0006_experienced_route_name` updates constraints and the draft key labels, while retaining Advanced as a legacy-compatible database value for older records. The Edge Function maps legacy Advanced assessment attempts to the Experienced key set. Existing application rows were not rewritten.

### 6. Application schema version 1

Migration `0007_application_schema_v1` adds:
- `learning_goals`
- `work_sample_url`
- `application_schema_version`
- `declaration_version`
- `privacy_notice_version`

The database checks that any work-sample URL uses HTTPS and is no longer than 2,048 characters.

### 7. Applicant identity groundwork

Migration `0008_applicant_auth_identity` adds a private applicant-auth identity link and related verification fields. The branch also includes the applicant-access UI and identity helper, but applicants are not yet fully provisioned with verified accounts or a complete recovery/session lifecycle. Existing reference-plus-email access remains supported during transition. Email syntax validation does not establish mailbox ownership.

### 8. Private Learning Potential bank storage

Migration `0009_assessment_bank_content` adds a private, versioned assessment-bank table. The live T4SC database contains the applicant-facing content for LP-A v0.1: the Nuru rules/explanation, worked example and ten two-mark questions (20 raw marks; 20–25 minutes). Its approval state is `draft_not_approved`.

The table has RLS enabled, and anon/authenticated roles have no select grant. Only the service role can read it. Expected answers and reviewer rubrics were not seeded into the table. The bank is not exposed through the applicant UI or any public API because the source pack explicitly marks LP-A v0.1 as a first complete draft for review, not approved. No LP-A attempt can be started and no LP-A result can affect a qualification decision.

The source's exact qualifying thresholds and per-component minimums remain unapproved; the scoring system therefore continues to keep admissions decisions disabled.

### 8. Public admissions copy

The feature branch removes the superseded five-component weighting and draft pass bands from public pages. Admissions, Assessments and How It Works now describe the four components qualitatively, the automated qualification direction, the 15-calendar-day cycle and the full 48-hour offer response window without exposing internal pass thresholds or answer keys.

### 10. Preview write protection

The Vercel Preview environment has two environment flags:
- `T4SC_PREVIEW_READ_ONLY=true` (server-only).
- `NEXT_PUBLIC_T4SC_PREVIEW_READ_ONLY=true` (client UI notice).

The server API helper blocks application creation, attempt start/save and final assessment submission whenever the runtime is a Preview deployment, development runtime or explicitly read-only. Read-only status lookups remain available. Production requests are not blocked by this preview policy. This protects the live Supabase database from accidental test submissions through the public preview URL.

## Deployment and verification state

- T4SC Supabase project: `qhslwfasplgigamujxvj`.
- Applied migrations: `0001_t4sc_recruitment_schema`, `0002_application_and_assessment_fields`, `0003_service_role_grants_and_fk_indexes`, `0004_assessment_submission_security`, `0005_assessment_attempts`, `0006_experienced_route_name`, `0007_application_schema_v1`, `0008_applicant_auth_identity`, `0009_assessment_bank_content`.
- Deployed Edge Function: `t4sc-api`, version **10**, ACTIVE.
- `private_system_secrets`: one SHA-256 digest for the Next.js-to-Edge-Function proxy credential. RLS is enabled; anon/authenticated have no table grants. The raw credential is a Sensitive Vercel environment variable only. Edge Function v12 requires this proxy credential for the new schema-v1 application flow and all official attempt operations; old production compatibility endpoints remain available until the updated frontend is released.
- `assessment_answer_keys`: 42 legacy sample rows, private to service role.
- `assessment_bank_content`: one LP-A v0.1 draft, 10 questions / 20 raw marks, status `draft_not_approved`.
- Existing live applications: two, both Beginner at the last verification. The application rows have not been modified by this implementation slice.
- `assessment_submissions`: zero rows at the last verification.
- `assessment_attempts`: zero rows at the last verification. No real applicant attempt was created for testing.
- Vercel Preview environment is configured read-only; application and assessment mutation requests are rejected before reaching Supabase. Production environment is not set to read-only.
- Answer-key, assessment-bank, attempt and private-secret tables: RLS enabled; `anon` and `authenticated` cannot select; `service_role` can.
- GitHub Actions on commit `81b4500bca94df36c1cdd344a190a99f28511fb5`: **42/42 tests passed**; `next build` compiled, TypeScript passed and all 24 routes were generated. A the latest all-action proxy experiment was narrowed for backward compatibility with the current production frontend; Edge v12 is deployed and the feature-branch CI has been rerun.
- The CI workflow includes a build-only placeholder Supabase URL/publishable key and read-only preview flags; it never uses production applicant data.
- Vercel Preview has read-only environment flags and the API helper blocks applicant/assessment writes before Supabase.
- A fresh Vercel preview could not be generated because Vercel returned `402 payment_required` after the free-tier deployment API cap of 100 deployments/day. The previous failed build at commit `5d58a11c058f971c8e23e619f6b47efb75a699f0` had a duplicate `email` property; that was fixed, and the current head passed the independent GitHub Actions production build. There is no current preview URL for the latest commit. The production site remains unchanged.
- The Next.js changes remain on the feature branch and have not been merged into `main` or deployed to the production website. Supabase migrations and Edge Function updates are already on the live T4SC backend.

### 8. Verified applicant accounts and ownership binding

The feature branch now adds a passwordless applicant access route at `/applicant-access`. It sends a Supabase magic link, creates an Auth user when necessary, and returns to the intended applicant route after the callback. The sign-in form uses a generic success message so it does not reveal whether an email was already registered.

The Next.js server helper accepts an applicant context only after `auth.getUser()` confirms a user, email, and `email_confirmed_at`. The API routes forward that user's access token to the Edge Function. The Edge Function validates the bearer token with Supabase Auth, requires the token's email to match, writes `auth_user_id` to new v1 applications, and claims an unowned legacy application only when the verified account email matches the application email. Assessment attempts and new-attempt submissions must belong to the same verified Auth user.

The application and portal forms use the signed-in verified email rather than letting applicants type a different account email. The portal status and community access requests also require the verified session.

**Supabase dashboard configuration still required:** set the Auth Site URL to `https://t4sc-recruitment-website.vercel.app` and add `https://t4sc-recruitment-website.vercel.app/auth/callback` to the allowed redirect URLs. This Auth setting could not be updated through the connected Supabase controls. Do not tell applicants that magic-link access works on production until this redirect configuration is confirmed.

The previous production website still uses its older public form and reference/email status route until this feature branch is merged. The deployed Edge Function retains compatibility for legacy application submissions and unclaimed legacy status lookups; the new v1/attempt flow is identity-bound.

### 11. Private API proxy credential

Migration `0010_private_api_proxy_secret` adds `public.private_system_secrets`. The database holds only a SHA-256 digest for the `next_api_proxy` credential. RLS is enabled; browser roles have no grants. The raw 256-bit credential is stored as a Sensitive Vercel environment variable named `T4SC_API_PROXY_SECRET` for Production, Preview and Development, and is used only by the Next.js server API helper.

The Next.js helper is marked `server-only` and sends the credential in `x-t4sc-api-proxy-secret`. Edge Function v12 hashes the supplied value and compares it with the stored digest before it accepts the new schema-v1 application path or any official attempt start/read/save and attempt-bound final submission. This prevents direct invocation of the new verified-account/attempt flow. The old production form, old reference/email status lookup and legacy submission path remain compatible until the new frontend is merged and released. The Vercel Preview write guard independently blocks mutations before the Edge Function is called.

Legacy API compatibility remains for the existing production form/status path until the new branch is merged. The proxy secret is not stored in source control or sent to browser components. Vercel Preview write blocking remains an independent guard, so a preview request is rejected before it reaches Supabase.

### 9. Private Next.js-to-Edge proxy authentication

Migration `0010_private_api_proxy_secret` created a hash-only record in `public.private_system_secrets`. A high-entropy server-only `T4SC_API_PROXY_SECRET` has now been set as a Sensitive Vercel environment variable for production, preview and development; only its SHA-256 digest is stored in Supabase. The Edge Function requires the matching `x-t4sc-api-proxy-secret` header for all API actions, including legacy compatibility operations. The Next.js API helper sends this header only from server-side code and fails closed if it is not configured. The legacy helper on `main` was also patched to send the header so the older production routes can continue to call the protected Edge Function.

This is a shared server-to-server secret, not an applicant credential. It must never use a `NEXT_PUBLIC_` prefix, be returned to the browser, or appear in logs. Rotate it by updating both the Vercel Sensitive variable and the stored hash together.

## Remaining launch blockers

1. **Official assessment bank integration.** Replace the legacy Common Reasoning and three-question department mini-screens with the complete current CR-A v0.2, LP-A v0.1 and all 12 department/experience banks, including the latest wording, marking and protected answer keys.
2. **Rubric-based automatic evaluation.** Implement and validate written/practical scoring. Persist criterion marks, evidence/reasons, confidence, evaluator version, rubric version and timestamp. Evaluator failure must remain pending/technical.
3. **Applicant account completion.** Passwordless verified-email sign-in and server-side ownership binding are implemented on this branch. Configure and verify the production Auth redirect allow-list, add account-change/support processes and complete the remaining verified recovery and session-lifecycle tests. Legacy records can be claimed only by a verified account using the same email address.
4. **Rate limiting and abuse protection.** Add proportionate server-side throttling to application, status, attempt and submission endpoints; avoid exposing whether an email/reference pair exists through overly detailed error differences.
5. **Admissions state machine.** Only coarse progress labels currently update. Initial qualifying gate, final automated qualification, primary/alternative-department evaluation and transfer acceptance, automated recommendation, formal offer, 48-hour response and expiry processing are not implemented yet.
6. **15-day operating schedule.** Implement server-owned cycle dates, stage windows, applicant-specific deadlines, notification delivery and offer expiry. No attempt timer currently runs because the time-limit settings are not configured.
7. **Reviewer roles and audit.** The admin route still confirms authentication only. Implement role-specific permissions/RLS, append-only audit events, oversight views and verified correction/recalculation before any reviewer can access applicant data.
8. **Privacy and safeguarding.** Complete and document privacy, retention/deletion, age-band/guardian-consent, safeguarding, support/escalation, jurisdiction and provider/data-location reviews before a real cohort.
9. **Phone/accessibility validation.** Conduct real phone-only, low-bandwidth, offline/reconnect, accessibility, shared-device and cross-applicant-isolation tests. Build success is not a substitute for these.
10. **Repository history.** The GitHub repository is public, and older commits contain browser-side answer-key copies. Removing keys from the current branch does not erase Git history or existing clones. Treat those copies as exposed; use a replacement bank and make the repository private before relying on question secrecy. This visibility change has not been performed.

## Security note

RLS advisor notices stating “RLS enabled, no policy” are informational for the protected assessment tables: browser roles have no table grants and the private Edge Function uses the server-managed service-role credential. Do not add broad authenticated policies just to silence the notices.

This is a partial implementation foundation, not a statement that T4SC is ready to accept or decide a live admissions cohort.


## 6. Reviewer workspace

The private `/admin` workspace now authenticates the signed-in account and retrieves applicant records only through the server-side reviewer API. The Edge Function checks the active `reviewer_memberships` role on every request; the live database currently has two active `admissions_admin` memberships. The page displays application details, submission/scoring states, reviewer notes and status history. Admissions administrators can add internal notes and record only non-final progress stages. It does not permit staff to edit marks or issue final admissions decisions.

Reviewer list/detail actions are read-only and available in preview. Reviewer note and status mutations are blocked in preview by the deployment write guard.

## 7. Current live launch gates

- 26 assessment-bank records exist in the private database; all are `draft_not_approved` and marked `blocked_until_approval` for applicant exposure.
- The 42 legacy objective answer-key rows are samples only; they cannot support final admissions scoring.
- The live database has no active admissions cycle, no admissions state records and no formal offers.
- New assessment attempts are now blocked server-side unless the matching bank is approved and a cycle is active. An existing attempt can still be resumed to preserve its checkpoint.
- Assessment submission requires a verified applicant account and official attempt credentials.
- Numeric qualification thresholds remain draft values; the weighted scoring module is not enabled for live decisions.
- Written/practical rubric evaluation still needs independently marked reference samples and route calibration.
- Telegram access remains fail-closed until the configured invitation is verified as Request-to-Join and an accepted formal offer exists.
- Supabase leaked-password protection remains disabled and must be enabled in project Auth settings before a full live intake.
- The Vercel team is on the Hobby plan; confirm the project's exact use complies with the plan before treating this as a production admissions service.
