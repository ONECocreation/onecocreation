import { createHmac, randomInt } from "node:crypto";

/**
 * EMAIL SIGN-IN (the Admiral's ask, 0018.05.15): a code to your inbox, no
 * keys needed — the reach door beside the sovereign one. The code lives in
 * the vault for ten minutes; the session that follows is a normal member
 * session in the special space "email", so every "signed in?" check on the
 * site just works. Bitcoin-native identity stays the first door; this one
 * is for the soul who only has an inbox.
 */

const CODE_TTL_S = 600;
const MAX_TRIES = 5;

function restEnv(): { url: string; token: string } | null {
  const url = process.env.KV_REST_API_URL;
  const token = process.env.KV_REST_API_TOKEN;
  return url && token ? { url, token } : null;
}

async function kv(cmd: unknown[]): Promise<unknown> {
  const rest = restEnv();
  if (!rest) throw new Error("email auth: vault not configured");
  const res = await fetch(rest.url, {
    method: "POST",
    headers: { Authorization: `Bearer ${rest.token}`, "Content-Type": "application/json" },
    body: JSON.stringify(cmd),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`email auth: KV ${res.status}`);
  return ((await res.json()) as { result: unknown }).result;
}

export function emailAuthConfigured(): boolean {
  return restEnv() !== null;
}

const codeKey = (email: string) => `auth:email:code:${email.toLowerCase()}`;
const triesKey = (email: string) => `auth:email:tries:${email.toLowerCase()}`;
const welcomedKey = (email: string) => `auth:email:welcomed:${email.toLowerCase()}`;

/** The code is stored HASHED — a vault peek must not mint sessions. */
function hashCode(email: string, code: string): string {
  return createHmac("sha256", process.env.SEAT_SECRET || "")
    .update(`${email.toLowerCase()}|${code}`)
    .digest("hex");
}

export async function mintCode(email: string): Promise<string> {
  const code = String(randomInt(100000, 1000000));
  await kv(["SET", codeKey(email), hashCode(email, code), "EX", String(CODE_TTL_S)]);
  await kv(["DEL", triesKey(email)]);
  return code;
}

export async function verifyCode(email: string, code: string): Promise<boolean> {
  const tries = Number((await kv(["INCR", triesKey(email)])) ?? 1);
  await kv(["EXPIRE", triesKey(email), String(CODE_TTL_S)]);
  if (tries > MAX_TRIES) return false; // burn the window, not the inbox
  const stored = (await kv(["GET", codeKey(email)])) as string | null;
  if (!stored || stored !== hashCode(email, code)) return false;
  await kv(["DEL", codeKey(email)]);
  await kv(["DEL", triesKey(email)]);
  return true;
}

/** TASK-156 (0018.06.17 a₿): the FIRST-sign-in marker. SET NX answers "OK"
 *  exactly once per email — the verify route pours the welcome gifts (list
 *  source `welcome`, the `welcome` letter, the free meditation) only behind
 *  a won claim, so a repeat sign-in — or a raced double submit — never
 *  re-pours them. */
/** Love's letter groups (2026-12-10): which of these emails have EVER signed
 *  in with the email door. The first-sign-in marker is written once per
 *  email and never cleared, so it is the house's record of "this soul is a
 *  member", even when the list record still carries an older door's source
 *  (a footer join who later signed in). Read in chunks with MGET; a vault
 *  error throws, and the caller refuses the group (never guesses). */
export async function signedInEmails(emails: string[]): Promise<Set<string>> {
  const out = new Set<string>();
  const all = [...new Set(emails.map((e) => e.toLowerCase()))];
  for (let i = 0; i < all.length; i += 100) {
    const chunk = all.slice(i, i + 100);
    const res = (await kv(["MGET", ...chunk.map(welcomedKey)])) as (string | null)[] | null;
    if (!Array.isArray(res)) throw new Error("email auth: MGET answered nothing");
    chunk.forEach((e, n) => {
      if (res[n] != null) out.add(e);
    });
  }
  return out;
}

export async function claimFirstSignIn(email: string): Promise<boolean> {
  const res = await kv(["SET", welcomedKey(email), String(Date.now()), "NX"]);
  return res === "OK";
}
