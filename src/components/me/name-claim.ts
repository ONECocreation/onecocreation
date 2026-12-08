/**
 * The community-name claim, said once (pac, block 979,3xx: "it should be a
 * cohesive easy process"). The constellation card on /me and the welcome
 * page both name an email member IN PLACE now, through `NameClaimField` —
 * and this file is the rule both read, so they can never drift apart.
 *
 * Nothing here is new law. It is the door's own walk (DoorSheet.tsx's
 * `wishChanged`/`claimName`) lifted out so it can be shared:
 *  - typing keeps only a-z, 0-9 and "-" and lowercases as you go;
 *  - under 3 characters nothing is asked yet;
 *  - the live answer is `GET /api/member/availability?handle=` — the same
 *    endpoint, so the same rules (registry.ts `validateHandle`: 3-20
 *    characters, the reserved-name list) and the same words come back
 *    ("3-20 characters", "reserved name", "already claimed");
 *  - the save is the same `PUT /api/member/profile` the doors make, and its
 *    409 reason ("That name is taken. Try another.") shows as-is.
 */

export type Avail = "idle" | "checking" | "free" | "taken";

export interface AvailabilityAnswer {
  handle?: string;
  available?: boolean;
  reason?: string | null;
}

/** The longest name the registry takes (registry.ts `checkHandleFormat`). */
export const NAME_MAX = 20;
/** Under this, the field stays quiet — no question sent yet. */
export const NAME_MIN = 3;

/** What the field keeps as you type — DoorSheet.tsx's own cleaning. */
export function cleanWish(v: string): string {
  return v.toLowerCase().replace(/[^a-z0-9-]/g, "").slice(0, NAME_MAX);
}

export function availabilityUrl(name: string): string {
  return `/api/member/availability?handle=${encodeURIComponent(name)}`;
}

/** Read the availability answer for `name`. `null` = a stale answer for a
 *  name the member has since typed past (DoorSheet.tsx's guard), so it is
 *  dropped instead of painted over the newer question. */
export function readAvailability(
  name: string,
  d: AvailabilityAnswer | null,
): { avail: "free" | "taken"; reason: string | null } | null {
  if (!d) return { avail: "taken", reason: null };
  if (d.handle !== name && (d.handle == null || !name.startsWith(d.handle))) return null;
  return { avail: d.available ? "free" : "taken", reason: d.reason ?? null };
}

/** The words under the field, for the aria-live line. */
export function availabilityWords(avail: Avail, reason: string | null): string {
  if (avail === "checking") return "checking…";
  if (avail === "free") return "✓ this name is free";
  if (avail === "taken") return `✗ ${reason ?? "not available — try another"}`;
  return "";
}

/** The claim button only wakes once the live check says the name is free. */
export function canClaim(name: string, avail: Avail, busy: boolean): boolean {
  return !busy && name.length >= NAME_MIN && avail === "free";
}

/** The PUT body. The community name doubles as the call-me name ONLY when
 *  the member has none yet — a call-me name they already chose is kept. */
export function claimBody(name: string, alsoCallMe: boolean): { accountName: string; displayName?: string } {
  return alsoCallMe ? { accountName: name, displayName: name } : { accountName: name };
}

/** The call-me name: the profile route keeps up to 48 characters, trimmed. */
export const CALL_ME_MAX = 48;
export function cleanCallMe(v: string): string {
  return v.trim().slice(0, CALL_ME_MAX);
}
