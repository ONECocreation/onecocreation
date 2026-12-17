import { safeMemberName } from "./call-name.ts";

/**
 * SERVER-SIDE: the name a signed-in member wears in a room (the Matrix chat
 * and the Jitsi call), by call-name.ts's one rule. A key member's own tag
 * IS their public name. An email member's comes from their little profile
 * (the same vault doc /api/member/profile keeps): the "call me" name
 * (`displayName`), else their community name (`accountName`), the same
 * order the header's who-am-I reads (session-read.ts). Round 2: with no
 * chosen name, the FRONT of their email ("pac"), never the whole address
 * or its domain; "Member xxxx" only if even that is empty.
 *
 * `read` is injectable so the tests can drive it without a vault.
 */
export type ProfileRead = (email: string) => Promise<{ displayName?: unknown; accountName?: unknown } | null>;

async function vaultProfile(email: string): Promise<{ displayName?: unknown; accountName?: unknown } | null> {
  const url = process.env.KV_REST_API_URL;
  const token = process.env.KV_REST_API_TOKEN;
  if (!url || !token) return null;
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(["GET", `member:profile:${email.toLowerCase()}`]),
      cache: "no-store",
    });
    if (!res.ok) return null;
    const raw = ((await res.json()) as { result?: unknown }).result;
    return typeof raw === "string" ? (JSON.parse(raw) as { displayName?: unknown; accountName?: unknown }) : null;
  } catch {
    return null;
  }
}

export async function memberRoomName(
  member: { handle: string; space: string },
  read: ProfileRead = vaultProfile,
): Promise<string> {
  const seed = `${member.handle}@${member.space}`;
  if (member.space !== "email") return safeMemberName([member.handle], seed);
  const p = await read(member.handle);
  const str = (v: unknown) => (typeof v === "string" ? v : "");
  /* A name the member TYPED (profile "call me" / community name) stands even
     when it happens to equal their email's first half ("Love" for
     love@…): it is their choice, not a leak. Only an email shape is
     refused. */
  /* round 2 (decision 4): no chosen name → the FRONT of the email
     ("pac"), never the whole address, never its domain */
  return safeMemberName([str(p?.displayName), str(p?.accountName)], seed, member.handle);
}
