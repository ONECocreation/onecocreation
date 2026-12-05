import crypto from "crypto";
import { isOperatorEmail } from "./operator-auth";
import { siteBase, validEmail } from "./subscribers";

/**
 * THE READING DOOR (Lane B, block 978,929; plan DONE-oc-letter-signin-scope-978214,
 * ruled GO by the Admiral 2026-12-05): the reading letter's button signs the
 * reader in.
 *
 * Three pieces, one home:
 *
 * 1. THE KEY. `<email, base64url>.<exp>.<hmac>`, the HMAC over
 *    `reading-door|<email>|<exp>` with a SUB-KEY derived from SEAT_SECRET and
 *    the label "reading-door-v1". The member cookie, the order key and the
 *    unsubscribe link all sign with SEAT_SECRET itself, so no signature from
 *    any of them can ever pass here, nor this one there. Good MANY times
 *    (a mail scanner opening the link first does not spend it) until about
 *    3 hours after the next reading starts, and never longer than 7 days.
 *    No key is ever made for an operator address.
 *
 * 2. THE SWAP. `withReadingDoor` rewrites ONLY `href`s that point at the
 *    site's own `/reading` page (optionally `?part=1..4`, optionally a
 *    `#fragment`) into `/reading/door?k=…`. Everything else (the replays, the
 *    unsubscribe link, outside links, `/reading-room`, `//evil/reading`)
 *    stays byte for byte. It runs at the moment a copy LEAVES: the queue's
 *    tick for list sends, and the direct sends of the reading and join
 *    letters. Never for a test copy, the queued HTML, or the /letters web
 *    copy, which all keep plain links.
 *
 * 3. THE LANDING (`app/reading/door/route.ts`) checks the key, re-checks the
 *    operator list, sets the same 30-day member cookie the code sign-in sets,
 *    and 303s to a clean `/reading`. A bad, old or operator key lands on the
 *    same page with no cookie.
 *
 * Accepted cost (ruled): a forwarded letter signs the next person in as the
 * reader until the key expires. Limits: the short window, member session
 * only, never an operator seat.
 */

const LABEL = "reading-door-v1";
const PURPOSE = "reading-door";
/** about three hours after the next reading starts */
export const READING_DOOR_GRACE_MS = 3 * 60 * 60 * 1000;
/** and never longer than seven days from the moment the copy leaves */
export const READING_DOOR_MAX_MS = 7 * 24 * 60 * 60 * 1000;
export const READING_DOOR_PATH = "/reading/door";

function subKey(): Buffer | null {
  const s = process.env.SEAT_SECRET?.trim();
  if (!s) return null;
  return crypto.createHmac("sha256", s).update(LABEL).digest();
}

function sign(key: Buffer, email: string, exp: number): string {
  return crypto.createHmac("sha256", key).update(`${PURPOSE}|${email}|${exp}`).digest("hex");
}

/** The expiry a copy leaving at `nowMs` carries: ~3h after the next reading's
 *  start (the one in progress counts), capped at 7 days. No reading on the
 *  schedule: the 7-day cap. */
export function readingDoorExpiry(nowMs: number, nextStartMs: number | null): number {
  const cap = nowMs + READING_DOOR_MAX_MS;
  if (nextStartMs === null || !Number.isFinite(nextStartMs)) return cap;
  return Math.min(nextStartMs + READING_DOOR_GRACE_MS, cap);
}

/** Make the key for one reader, or null: no secret, a bad address, an
 *  operator address, or an expiry already passed. */
export function mintReadingDoorKey(email: string, expMs: number, nowMs = Date.now()): string | null {
  const key = subKey();
  const e = email.trim().toLowerCase();
  if (!key || !validEmail(e) || isOperatorEmail(e)) return null;
  const exp = Math.floor(expMs);
  if (!Number.isFinite(exp) || exp <= nowMs || exp > nowMs + READING_DOOR_MAX_MS) return null;
  return `${Buffer.from(e, "utf8").toString("base64url")}.${exp}.${sign(key, e, exp)}`;
}

/** Check a presented key. Answers the email it unlocks, or not-ok for a
 *  missing secret, a malformed, tampered, expired or over-long key, or an
 *  operator address (re-checked here at landing, not only at minting). */
export function verifyReadingDoorKey(raw: string, nowMs = Date.now()): { ok: true; email: string } | { ok: false } {
  const key = subKey();
  if (!key || typeof raw !== "string" || raw.length > 512) return { ok: false };
  const m = raw.match(/^([A-Za-z0-9_-]{1,340})\.(\d{1,16})\.([a-f0-9]{64})$/);
  if (!m) return { ok: false };
  let email: string;
  try {
    email = Buffer.from(m[1], "base64url").toString("utf8");
  } catch {
    return { ok: false };
  }
  /* the encoding must round-trip: no second spelling of the same key */
  if (Buffer.from(email, "utf8").toString("base64url") !== m[1]) return { ok: false };
  if (email !== email.trim().toLowerCase() || !validEmail(email)) return { ok: false };
  const exp = Number(m[2]);
  if (!Number.isSafeInteger(exp) || nowMs > exp) return { ok: false };
  /* a key can never claim more than the 7-day window, even a signed one */
  if (exp - nowMs > READING_DOOR_MAX_MS) return { ok: false };
  const expected = sign(key, email, exp);
  try {
    if (!crypto.timingSafeEqual(Buffer.from(m[3]), Buffer.from(expected))) return { ok: false };
  } catch {
    return { ok: false };
  }
  if (isOperatorEmail(email)) return { ok: false };
  return { ok: true, email };
}

/* ── the swap ─────────────────────────────────────────────────────────── */

function decodeAttr(s: string): string {
  return s.replace(/&amp;/g, "&");
}
function encodeAttr(s: string): string {
  return s.replace(/&/g, "&amp;");
}

/** The origins counted as "the site": siteBase()'s own origin, plus its
 *  www/apex twin on https (Love writes `https://onecocreation.com/reading`
 *  by hand whatever the deploy's own base says). Nothing else. */
function siteOrigins(): Set<string> {
  const out = new Set<string>();
  try {
    const u = new URL(siteBase());
    out.add(u.origin);
    if (u.protocol === "https:") {
      const twin = u.hostname.startsWith("www.") ? u.hostname.slice(4) : `www.${u.hostname}`;
      out.add(`https://${twin}${u.port ? `:${u.port}` : ""}`);
    }
  } catch {
    /* no usable base: no origin counts, nothing is rewritten */
  }
  return out;
}

/** When `href` (already attribute-decoded) points at the site's own
 *  /reading page, answer the door URL's pieces: the origin, the part (if
 *  any) and the fragment (if any). Else null. Strict on purpose. */
export function matchReadingHref(href: string, origins = siteOrigins()): { origin: string; part: string | null; hash: string } | null {
  if (!/^https?:\/\//i.test(href)) return null; // the letters write absolute links; anything else is left alone
  let u: URL;
  try {
    u = new URL(href);
  } catch {
    return null;
  }
  if (u.username || u.password) return null;
  if (!origins.has(u.origin)) return null;
  if (u.pathname !== "/reading" && u.pathname !== "/reading/") return null;
  let part: string | null = null;
  const keys = [...u.searchParams.keys()];
  if (keys.length > 1) return null;
  if (keys.length === 1) {
    if (keys[0] !== "part") return null;
    const v = u.searchParams.get("part") ?? "";
    if (!/^[1-4]$/.test(v)) return null;
    part = v;
  } else if (u.search && u.search !== "?") return null;
  if (u.hash && !/^#[A-Za-z0-9_-]{0,64}$/.test(u.hash)) return null;
  return { origin: u.origin, part, hash: u.hash };
}

/** Rewrite every `href="…"` that points at the site's own /reading into the
 *  reader's door. Pure: the same html back when `key` is null or nothing
 *  matches. Only double-quoted href attributes are touched (the only shape
 *  the letter renderers write). */
export function withReadingDoor(html: string, key: string | null): string {
  if (!key) return html;
  const origins = siteOrigins();
  return html.replace(/(\bhref=")([^"]*)(")/g, (whole, pre: string, value: string, post: string) => {
    const hit = matchReadingHref(decodeAttr(value), origins);
    if (!hit) return whole;
    const door = `${hit.origin}${READING_DOOR_PATH}?k=${key}${hit.part ? `&part=${hit.part}` : ""}${hit.hash}`;
    return `${pre}${encodeAttr(door)}${post}`;
  });
}

/** The next reading's start as the site's saved schedule sees `nowMs`, or
 *  null (schedule off, unreadable, or none). */
async function nextReadingStart(nowMs: number): Promise<number | null> {
  try {
    const [{ getSiteConfig }, { nextReading, DEFAULT_READING_SCHEDULE }] = await Promise.all([
      import("./site-config"),
      import("./reading-schedule"),
    ]);
    const { reading } = await getSiteConfig();
    return nextReading(reading ?? DEFAULT_READING_SCHEDULE, nowMs)?.startsAtMs ?? null;
  } catch {
    return null;
  }
}

/** The send-time call: the reader's copy of `html` with their door in it.
 *  Fails CLOSED to the plain html (no key minted, links unchanged) on any
 *  error, so a hiccup here never costs the letter. */
export async function readingDoorHtmlFor(to: string, html: string, nowMs = Date.now()): Promise<string> {
  try {
    if (!html.includes("/reading")) return html;
    const exp = readingDoorExpiry(nowMs, await nextReadingStart(nowMs));
    return withReadingDoor(html, mintReadingDoorKey(to, exp, nowMs));
  } catch {
    return html;
  }
}
