/**
 * OPERATOR WRITES COME FROM THIS SITE (block 979,629).
 *
 * The operator cookie used to be SameSite=Strict, and Strict was quietly
 * doing the CSRF work for most of the console's write routes: of the 47
 * operator-gated routes that change something, only 7 checked the request's
 * Origin, and every JSON route reads its body with `request.json()`, which
 * parses a cross-site `<form enctype="text/plain">` post just as happily.
 * (The email seat already rode the Lax member cookie, so those routes were
 * open to a cross-site form for an email-seat operator even before this.)
 *
 * The cookie is Lax now (Love arriving from an email link stays signed in),
 * so the check moves here, ONE place, run by src/proxy.ts in front of every
 * operator route:
 *
 *  - A state-changing method (anything but GET/HEAD/OPTIONS) on an operator
 *    path that CARRIES A SESSION COOKIE (the operator cookie or the member
 *    cookie the email seat rides) must come with an Origin whose host is
 *    this request's own host. Browsers send Origin on every such request, so
 *    the console's own fetches always pass; a cross-site form, fetch or
 *    redirect does not (missing, "null", malformed or foreign Origin).
 *  - A request with no session cookie is passed through: it carries no
 *    ambient credential to forge (the Vercel cron's bearer, the VPS's seat
 *    secret, a webhook), and the route's own gate still decides.
 *  - The few GETs that ACT (the mail tick: drains the queue, can draft a
 *    letter) refuse a cookie-carrying request the browser marks as coming
 *    from another site (Sec-Fetch-Site: cross-site / same-site), because a
 *    Lax cookie rides a top-level cross-site link.
 *
 * Edge-safe and import-free on purpose (the proxy runs it): the cookie names
 * are mirrored here and pinned equal to their real definitions by
 * tests/operator-csrf.test.ts.
 */

/** mirrors operator-auth.ts's OPERATOR_COOKIE (pinned by test) */
export const OPERATOR_COOKIE_NAME = "fe-operator";
/** mirrors member-auth.ts's MEMBER_COOKIE, the cookie the email seat rides (pinned by test) */
export const MEMBER_COOKIE_NAME = "pa-fren";

/** Every path an operator cookie can WRITE through. A new operator route
    outside these fails tests/operator-csrf.test.ts until it is listed here
    (and in proxy.ts's matcher) or checks strictSameOrigin itself. */
export const OPERATOR_WRITE_PATHS: readonly string[] = [
  "/api/admin",
  "/api/brand",
  "/api/copilot",
  "/api/mail",
  "/api/media",
  "/api/puck",
  "/api/recordings",
  "/api/tickets",
];

/** GET routes that change something when an operator calls them. */
export const OPERATOR_ACTING_GETS: readonly string[] = ["/api/mail/tick"];

const SAFE = new Set(["GET", "HEAD", "OPTIONS"]);

function under(pathname: string, base: string): boolean {
  return pathname === base || pathname.startsWith(base + "/");
}

export function isOperatorWritePath(pathname: string): boolean {
  return OPERATOR_WRITE_PATHS.some((base) => under(pathname, base));
}

/** Does the Cookie header carry a session (operator or member) by NAME? */
export function carriesSession(cookieHeader: string | null): boolean {
  if (!cookieHeader) return false;
  return cookieHeader.split(";").some((pair) => {
    const name = pair.split("=")[0].trim();
    return name === OPERATOR_COOKIE_NAME || name === MEMBER_COOKIE_NAME;
  });
}

/** Origin present, well-formed, and naming this request's own host. */
export function originIsHost(headers: Headers): boolean {
  const origin = headers.get("origin");
  const host = headers.get("host");
  if (!origin || !host || origin === "null") return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

/**
 * Why this request must be refused, or null when it may go on to the route.
 * `pathname` is the request path (no query); `method` as sent.
 */
export function operatorRequestRefusal(method: string, pathname: string, headers: Headers): string | null {
  if (!isOperatorWritePath(pathname)) return null;
  if (!carriesSession(headers.get("cookie"))) return null;
  const m = method.toUpperCase();
  if (SAFE.has(m)) {
    if (m !== "GET" || !OPERATOR_ACTING_GETS.some((p) => under(pathname, p))) return null;
    const site = headers.get("sec-fetch-site");
    return site === "cross-site" || site === "same-site" ? "cross-site request" : null;
  }
  return originIsHost(headers) ? null : "bad origin";
}
