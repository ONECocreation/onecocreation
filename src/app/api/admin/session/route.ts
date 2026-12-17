import {
  verifyOperatorLogin,
  makeOperatorToken,
  operatorFromCookieHeader,
  operatorsConfigured,
  isOperatorNpub,
  hasOperatorEmailSeat,
  operatorSetCookie,
  renewedOperatorCookie,
} from "@/lib/operator-auth";
import { memberFromRequest } from "@/lib/member-auth";
import { getEntry } from "@/lib/registry";

/* Who am I — the admin pages check this on load. `eligible` says the signed-in
   member's KEY is on the operator allowlist even when no operator session exists
   yet — the menu shows the admiral their door; the gate still takes a fresh
   signature to open it. */
export async function GET(request: Request) {
  const operator = operatorFromCookieHeader(request.headers.get("cookie"));
  if (!operator) {
    let eligible = false;
    const fren = memberFromRequest(request);
    if (fren) {
      const entry = await getEntry(fren.handle, fren.space);
      if (entry?.npub) eligible = isOperatorNpub(entry.npub);
    }
    // an allowlisted email door present anywhere in the cookie (any slot) —
    // lets OperatorGate say the email seat is what's missing, without
    // reaching for the allowlist env's name or value.
    const emailSeat = hasOperatorEmailSeat(request.headers.get("cookie"));
    return Response.json(
      { ok: false, configured: operatorsConfigured(), eligible, emailSeat },
      { status: 401 }
    );
  }
  /* block 979,629: renew on use. Every console page asks this on load, so a
     keyed session that is used at least once a month never runs out. */
  const renewed = renewedOperatorCookie(request.headers.get("cookie"));
  return Response.json({ ok: true, operator }, renewed ? { headers: { "Set-Cookie": renewed } } : undefined);
}

/* Sign in: a fresh PACS-CONSOLE-<ts> challenge signed by an allowlisted key. */
export async function POST(request: Request) {
  let body: { event?: unknown };
  try {
    body = await request.json();
  } catch {
    return Response.json({ ok: false, reason: "invalid request" }, { status: 400 });
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const result = verifyOperatorLogin(body.event as any);
  if (!result.ok) {
    return Response.json(result, { status: 403 });
  }
  const token = makeOperatorToken(result.pubkey);
  return Response.json(
    { ok: true, operator: result.pubkey },
    {
      headers: {
        "Set-Cookie": operatorSetCookie(token),
      },
    }
  );
}

/* A6 (Lumen's brief, block 975,990): the header's "Sign out" for the KEY seat.
   Clears the operator cookie only - a member seat in the same browser stays
   signed in (the member's own Sign out, DELETE /api/member/session, already
   clears both). Needs no proof: clearing your own cookie harms nobody. */
export async function DELETE() {
  return Response.json(
    { ok: true },
    { headers: { "Set-Cookie": operatorSetCookie("", 0) } }
  );
}
