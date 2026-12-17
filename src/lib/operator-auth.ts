import { createOperatorAuth } from "@onecocreation/operator-auth";
import { sessionsFromCookieHeader } from "./fren-auth";

/**
 * Operator auth — the injection shim. The package is brand-neutral; this
 * site's config enters here, from her own repo, and nowhere else: the
 * OPERATOR_NPUBS / OPERATOR_EMAILS allowlist envs, the SEAT_SECRET HMAC
 * source, the `fe-operator` cookie name, and the member-session reader the
 * email seat rides. Every consumer imports from this file, unchanged.
 */

export const {
  OPERATOR_COOKIE,
  operatorsConfigured,
  isOperatorNpub,
  isOperatorHex,
  verifyOperatorLogin,
  makeOperatorToken,
  verifyOperatorToken,
  operatorFromCookieHeader,
  hasOperatorEmailSeat,
  isOperatorEmail,
} = createOperatorAuth({
  npubsEnv: "OPERATOR_NPUBS",
  emailsEnv: "OPERATOR_EMAILS",
  secretEnv: "SEAT_SECRET",
  cookieName: "fe-operator",
  frenSessionsFromCookieHeader: sessionsFromCookieHeader,
});

/* block 979,629: the operator session cookie, built in ONE place. SameSite=Lax
   (was Strict): Strict dropped the cookie whenever Love arrived from an email
   link or another site, so she looked signed out until she reloaded. CSRF is
   no longer the cookie's job: src/proxy.ts runs src/lib/operator-csrf.ts in
   front of every operator write. A month, as before (the package's
   SESSION_TTL_MS; pinned equal by tests/operator-csrf.test.ts). */
export const OPERATOR_SESSION_MAX_AGE_S = 30 * 24 * 60 * 60;

/** Set-Cookie value for an operator token (or "" with maxAge 0 to clear it). */
export function operatorSetCookie(token: string, maxAgeS: number = OPERATOR_SESSION_MAX_AGE_S): string {
  return `${OPERATOR_COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAgeS}`;
}

/** Renew on use: a keyed operator token (not the email seat, which rides the
    member cookie) that is more than a day old is re-issued with a fresh
    month. Returns the Set-Cookie value, or null when nothing needs doing. */
export function renewedOperatorCookie(cookieHeader: string | null, now: number = Date.now()): string | null {
  const m = (cookieHeader ?? "").match(new RegExp(`(?:^|;\\s*)${OPERATOR_COOKIE}=([^;]+)`));
  const token = m?.[1];
  const pubkey = verifyOperatorToken(token);
  if (!token || !pubkey) return null;
  const exp = Number(token.split(".")[1]);
  const DAY = 24 * 60 * 60 * 1000;
  if (exp - now > OPERATOR_SESSION_MAX_AGE_S * 1000 - DAY) return null;
  return operatorSetCookie(makeOperatorToken(pubkey));
}
