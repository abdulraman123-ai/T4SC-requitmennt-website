import { NextResponse } from "next/server";
import { callT4SCApi } from "@/lib/t4sc-api";
import { getVerifiedApplicantContext } from "@/lib/applicant-auth";

const noStore = { "Cache-Control": "no-store, max-age=0" };

export async function POST(request: Request) {
  try {
    const body = await request.json();
    if (!body || typeof body !== "object" || Array.isArray(body) ||
        typeof body.attemptId !== "string" || typeof body.attemptToken !== "string") {
      return NextResponse.json({ error: "An official assessment attempt is required before submitting answers." }, { status: 400, headers: noStore });
    }

    const applicant = await getVerifiedApplicantContext();
    if (!applicant) {
      return NextResponse.json({ error: "Sign in to your T4SC applicant account before submitting an assessment." }, { status: 401, headers: noStore });
    }
    if (typeof body.email !== "string" || body.email.trim().toLowerCase() !== applicant.email) {
      return NextResponse.json({ error: "This assessment belongs to a different verified account." }, { status: 403, headers: noStore });
    }

    const result = await callT4SCApi("assessment_submit", body, applicant.accessToken);
    return NextResponse.json(result.data, { status: result.status, headers: noStore });
  } catch {
    return NextResponse.json({ error: "Invalid assessment request." }, { status: 400, headers: noStore });
  }
}
