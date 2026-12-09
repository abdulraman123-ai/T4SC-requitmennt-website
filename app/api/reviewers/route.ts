import { NextResponse } from "next/server";
import { callT4SCApi } from "@/lib/t4sc-api";
import { getVerifiedApplicantContext } from "@/lib/applicant-auth";
import type { T4SCApiAction } from "@/lib/t4sc-api-policy";

const allowedActions = new Set([
  "reviewer_banks",
  "reviewer_list",
  "reviewer_detail",
  "reviewer_add_note",
  "reviewer_set_status",
  "reviewer_score_submission",
]);
const noStore = { "Cache-Control": "no-store, max-age=0" };

export async function POST(request: Request) {
  try {
    const body = await request.json();
    if (!body || typeof body !== "object" || Array.isArray(body) ||
        typeof body.action !== "string" || !allowedActions.has(body.action)) {
      return NextResponse.json({ error: "Invalid reviewer request." }, { status: 400, headers: noStore });
    }

    const reviewer = await getVerifiedApplicantContext();
    if (!reviewer) {
      return NextResponse.json({ error: "Sign in with your authorised T4SC reviewer account." }, { status: 401, headers: noStore });
    }

    const result = await callT4SCApi(body.action as T4SCApiAction, body, reviewer.accessToken);
    return NextResponse.json(result.data, { status: result.status, headers: noStore });
  } catch {
    return NextResponse.json({ error: "The reviewer request could not be processed." }, { status: 400, headers: noStore });
  }
}
