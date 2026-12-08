/**
 * THE NAME A ROOM SHOWS (Heart Field phase 1; pac's ruling of 2026-12-08:
 * "Room chat shows ONLY the member's chosen profile name, never the email
 * address").
 *
 * One rule, pure and client-safe, used by the room chat (RoomView), the
 * who's-here roster (RoomPresence), the Matrix display name the site sets
 * at login (api/matrix/login) and the Jitsi call name (the room page):
 *
 *  1. the member's chosen name (an email member's profile "call me" name,
 *     else their community/account name; a key member's own tag),
 *  2. never anything with an "@" in it, never an email's local part, never
 *     the Matrix form of an email (`pac.at.example.com`),
 *  3. otherwise a neutral "Member" plus a short stable tag (4 hex from the
 *     member's own id), so two unnamed people can still be told apart.
 */

/** `pac.at.example.com` — mxidForSubject's spelling of an email. */
const MATRIX_EMAIL_FORM = /\.at\.[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/i;

export function looksLikeEmail(s: string): boolean {
  const t = s.trim();
  return t.includes("@") || MATRIX_EMAIL_FORM.test(t);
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
  const m = t.match(/^(.*)\.at\.[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/i);
  return m ? m[1] : "";
}

/** Is this name fit to show? Not empty, no email shape, not the given
 *  email's local part. */
export function nameIsSafe(name: string | null | undefined, email?: string | null): boolean {
  const t = (name ?? "").trim();
  if (!t) return false;
  if (looksLikeEmail(t)) return false;
  const local = email ? emailLocalPart(email) : "";
  if (local && t.toLowerCase() === local) return false;
  return true;
}

/** The first safe candidate (trimmed, at most 48 characters), else the
 *  neutral placeholder. `email` (when known) also rules out its local part. */
export function safeMemberName(
  candidates: readonly (string | null | undefined)[],
  seed: string,
  email?: string | null,
): string {
  for (const c of candidates) {
    if (nameIsSafe(c, email)) return (c as string).trim().slice(0, 48);
  }
  return placeholderName(seed);
}

/** The chat/roster label for one Matrix member: their display name when
 *  safe, else their mxid's local part when THAT is safe (a key member's
 *  tag), else "Member xxxx" seeded by the mxid. An email member's mxid
 *  (`@pac.at.example.com:server`) never shows, nor its `pac`. */
export function chatLabel(displayName: string | null | undefined, mxid: string): string {
  const local = mxid.startsWith("@") && mxid.includes(":") ? mxid.slice(1, mxid.indexOf(":")) : mxid;
  const email = MATRIX_EMAIL_FORM.test(local) ? local : null;
  return safeMemberName([displayName, local], mxid, email);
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
  const email = member.space === "email" ? member.handle : null;
  if (!nameIsSafe(current, email)) return true;
  if (isPlaceholderName(current) && !isPlaceholderName(wanted)) return true;
  if (member.space === "email") return current.trim() !== wanted.trim();
  return false;
}
