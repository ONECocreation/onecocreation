/**
 * THE NAME A ROOM SHOWS (Heart Field phase 1; pac's rulings of 2026-12-08:
 * "Room chat shows ONLY the member's chosen profile name, never the email
 * address"; round 2, decision 4: "it's ok to show the front of the email
 * ... they should just see pac", never "pac.at.pacsarcade.dot.org").
 *
 * One rule, pure and client-safe, used by the room chat (RoomView), the
 * who's-here roster (RoomPresence, roomRoster), the Matrix display name the
 * site sets at login (api/matrix/login) and the Jitsi call name (the room
 * page, /live):
 *
 *  1. the member's CHOSEN name (an email member's profile "call me" name,
 *     else their community/account name; a key member's own tag) — even
 *     when it equals the front of their email ("Love" for love@…);
 *  2. else the FRONT of their email only: what comes before the "@"
 *     ("pac"), however the email reached us — `pac@pacsarcade.org`, or the
 *     Matrix spelling of it, `pac.at.pacsarcade.org` (mxidForSubject turns
 *     "@" into ".at."; that localpart is what the old chat and who's-here
 *     showed when an account had no display name — the spelled-out form
 *     pac saw);
 *  3. else a neutral "Member" plus a short stable tag (4 hex from the
 *     member's own id), so two unnamed people can still be told apart.
 *
 * Never shown: an "@", ".at.", ".dot.", or any part of the domain.
 */

/** `pac.at.example.com` — mxidForSubject's spelling of an email. */
const MATRIX_EMAIL_FORM = /\.at\.[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/i;

export function looksLikeEmail(s: string): boolean {
  const t = s.trim();
  return t.includes("@") || MATRIX_EMAIL_FORM.test(t) || /\.(at|dot)\./i.test(t);
}

/** FNV-1a, 32-bit — no crypto import, same answer in the browser and on
 *  the server. Only ever a display tag, never a secret. */
export function memberTag(seed: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0").slice(0, 4);
}

export function placeholderName(seed: string): string {
  return `Member ${memberTag(seed)}`;
}

export function isPlaceholderName(s: string): boolean {
  return /^Member [0-9a-f]{4}$/.test(s.trim());
}

/** The local part of an email, however it's spelled (`a@b.c` or the
 *  Matrix form `a.at.b.c`) — "" when it isn't one. */
export function emailLocalPart(s: string): string {
  const t = s.trim().toLowerCase();
  if (t.includes("@")) return t.slice(0, t.indexOf("@"));
  const m = t.match(/^(.*?)\.at\.[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/i);
  return m ? m[1] : "";
}

/** Is this name fit to show? Not empty, no email shape. (A typed name
 *  equal to the email's front part IS fit: round 2, decision 4.) */
export function nameIsSafe(name: string | null | undefined): boolean {
  const t = (name ?? "").trim();
  if (!t) return false;
  return !looksLikeEmail(t);
}

/** The front of an email as a name: its local part when that is a clean,
 *  non-empty one, else "". Never the domain. */
export function frontOfEmail(s: string | null | undefined): string {
  const local = emailLocalPart(s ?? "").trim();
  return local && nameIsSafe(local) ? local.slice(0, 48) : "";
}

/** The name to show: the first fit candidate (trimmed, at most 48
 *  characters); else the front of an email-shaped candidate or of
 *  `email`; else the neutral "Member xxxx". */
export function safeMemberName(
  candidates: readonly (string | null | undefined)[],
  seed: string,
  email?: string | null,
): string {
  for (const c of candidates) {
    if (nameIsSafe(c)) return (c as string).trim().slice(0, 48);
  }
  for (const c of [...candidates, email]) {
    const front = c && looksLikeEmail(c) ? frontOfEmail(c) : "";
    if (front) return front;
  }
  return placeholderName(seed);
}

/** The chat/roster label for one Matrix member: their display name when
 *  fit to show, else the front of the email their display name or mxid
 *  spells (`@pac.at.example.com:server` → "pac"), else a key member's
 *  mxid tag, else "Member xxxx" seeded by the mxid. */
export function chatLabel(displayName: string | null | undefined, mxid: string): string {
  const local = mxid.startsWith("@") && mxid.includes(":") ? mxid.slice(1, mxid.indexOf(":")) : mxid;
  return safeMemberName([displayName, local], mxid);
}

/** The login route's replace rule for a name ALREADY on a member's Matrix
 *  account: replace it when it isn't fit to show (an email, the email's
 *  local part, the Matrix spelling of an email), or when it's our own
 *  "Member xxxx" stand-in and a real name now exists, or — for an email
 *  member, whose only naming place is the site's profile — when it no
 *  longer matches that profile name. A key member's own name stands. */
export function displayNameNeedsReplacing(
  current: string,
  wanted: string,
  member: { handle: string; space: string },
): boolean {
  if (current.trim() === wanted.trim()) return false; // already what they chose
  if (!nameIsSafe(current)) return true;
  if (isPlaceholderName(current) && !isPlaceholderName(wanted)) return true;
  if (member.space === "email") return current.trim() !== wanted.trim();
  return false;
}
