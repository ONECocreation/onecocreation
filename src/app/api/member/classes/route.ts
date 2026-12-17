import { NextResponse } from "next/server";
import { memberFromRequest } from "@/lib/member-auth";
import { tierForSubject } from "@/lib/member-tier";
import { pastClassesForMember } from "@/lib/class-archive";

export const dynamic = "force-dynamic";

/**
 * The member calendar's dots: past classes in every room THIS member can
 * open (the tier cascade, room-access.ts's one door). Signed out, or any
 * failure, answers an empty list, never another room's titles.
 */
export async function GET(request: Request) {
  try {
    const fren = memberFromRequest(request);
    if (!fren) return NextResponse.json({ ok: true, classes: [] });
    const tier = await tierForSubject(`${fren.handle}@${fren.space}`);
    const classes = await pastClassesForMember({ signedIn: true, tier });
    return NextResponse.json({ ok: true, classes }, { headers: { "Cache-Control": "private, no-store" } });
  } catch {
    return NextResponse.json({ ok: true, classes: [] });
  }
}
