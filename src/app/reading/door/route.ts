import { verifyReadingDoorKey } from "@/lib/reading-door";
import { isOperatorEmail } from "@/lib/operator-auth";
import { parseReadingPart } from "@/lib/reading-parts";
import { makeMemberToken, sessionsFromRequest, joinSessionTokens, MEMBER_COOKIE } from "@/lib/member-auth";

export const dynamic = "force-dynamic";

/**
 * THE READING DOOR'S LANDING (Lane B, block 978,929). The reading letter's
 * button arrives here as `/reading/door?k=<key>[&part=N][#stage]`.
 *
 * Every answer is the same 303 to a clean `/reading` (keeping only a valid
 * `?part=1..4`; the browser carries a `#stage` over on its own). The key never
 * reaches the address bar, and `Referrer-Policy: no-referrer` plus
 * `Cache-Control: no-store` keep it out of the referrer and any cache.
 *
 *  - Good key, browser not signed in: the same 30-day `pa-fren` member
 *    cookie the code sign-in sets (`api/auth/email/verify/route.ts`).
 *  - Browser already signed in (any valid session): the cookie is left
 *    exactly as it was. Safer on a shared device than switching people.
 *  - Bad, old, tampered or operator key: no cookie, the page as today with
 *    its sign-in box. Never an error page.
 *
 * It never touches the list (no `addSubscriber`), never pours the first
 * sign-in welcome (no `claimFirstSignIn`), takes no `next=` and logs only
 * "ok" or "bad". Operator addresses are refused twice: no key is minted for
 * one, and this route re-checks `isOperatorEmail` itself, because the
 * operator gate reads every slot of the member cookie.
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const part = parseReadingPart(url.searchParams.get("part"));
  const headers = new Headers({
    Location: part ? `/reading?part=${part}` : "/reading",
    "Referrer-Policy": "no-referrer",
    "Cache-Control": "no-store, max-age=0",
  });

  const raw = url.searchParams.get("k") ?? "";
  const checked = raw ? verifyReadingDoorKey(raw) : ({ ok: false } as const);
  const good = checked.ok && !isOperatorEmail(checked.email);
  console.log(`reading-door: ${good ? "ok" : "bad"}`);

  /* A person pressing a letter's button is a top-level page load. A browser
     that says this request is an image, a frame, a script or a fetch is
     some other page trying to sign this browser in quietly: it gets the
     same 303 and no cookie. (A mail scanner sends no such header and is
     unaffected; it just never shares its cookie with anyone.) */
  const dest = request.headers.get("sec-fetch-dest");
  const pageLoad = dest === null || dest === "document";

  if (good && checked.ok && pageLoad && sessionsFromRequest(request).length === 0) {
    const token = makeMemberToken(checked.email, "email");
    headers.append(
      "Set-Cookie",
      `${MEMBER_COOKIE}=${joinSessionTokens([token])}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${60 * 60 * 24 * 30}`,
    );
  }
  return new Response(null, { status: 303, headers });
}
