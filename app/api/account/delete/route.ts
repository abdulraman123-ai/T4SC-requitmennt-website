import { NextResponse } from "next/server";
import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { getSupabasePublishableKey, getSupabaseUrl } from "@/lib/env";
import { getApplicantSessionContext } from "@/lib/applicant-auth";
import { callT4SCApi } from "@/lib/t4sc-api";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const applicant = await getApplicantSessionContext();
    if (!applicant) {
      return NextResponse.json({ error: "Sign in to the account you want to delete." }, { status: 401 });
    }

    const body = await request.json();
    if (!body || typeof body !== "object" || Array.isArray(body) ||
        body.confirmation !== "DELETE" ||
        typeof body.password !== "string" ||
        body.password.length < 10 || body.password.length > 128) {
      return NextResponse.json({ error: 'Enter your current password and type DELETE to confirm.' }, { status: 400 });
    }

    const supabaseUrl = getSupabaseUrl();
    const publishableKey = getSupabasePublishableKey();
    if (!supabaseUrl || !publishableKey) {
      return NextResponse.json({ error: "Account services are temporarily unavailable." }, { status: 503 });
    }

    // Re-authenticate the same signed-in identity before allowing an irreversible delete.
    const verifier = createSupabaseClient(supabaseUrl, publishableKey, {
      auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
    });
    const { data: verified, error: verificationError } = await verifier.auth.signInWithPassword({
      email: applicant.email,
      password: body.password,
    });
    if (verificationError || verified.user?.id !== applicant.userId || !verified.session?.access_token) {
      return NextResponse.json({ error: "The current password could not be verified for this account." }, { status: 401 });
    }

    const result = await callT4SCApi("account_delete", { confirmation: "DELETE" }, verified.session.access_token);
    if (result.status !== 200 || result.data.deleted !== true) {
      return NextResponse.json(result.data, { status: result.status });
    }

    // Clear this browser's local Supabase session after the Auth account is removed.
    const sessionClient = await createClient();
    await sessionClient.auth.signOut({ scope: "local" }).catch(() => undefined);
    return NextResponse.json({ deleted: true }, { status: 200, headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ error: "The account deletion request could not be completed." }, { status: 400 });
  }
}
