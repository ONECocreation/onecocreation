import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { promises as fs } from "fs";
import path from "path";
import { vaultCommand, vaultConfigured } from "./entitlement";
import { SPACE_NAME } from "./identity-config";
import { liveCallRoomName } from "./live-call-name";
import { ROOMS } from "./matrix-rooms";

/**
 * RECORDINGS (block 979,318, lane oc-jibri-record): Love's Record button,
 * the box→site intake for finished Jibri recordings, and the signed
 * playback link. The red-hawk half is the Admiral kit
 * `briefings/vps-scripts/jibri-979318/` (files/oc-recordings.py is the other
 * end of every contract in this file; keep the two in step).
 *
 * FEATURE FLAG — everything here is OFF until ALL THREE env vars exist:
 *   RECORDINGS_INGEST_SECRET  HMAC key the box signs each webhook with (kit step 07)
 *   RECORDINGS_LINK_SECRET    the nginx secure_link secret (kit step 07)
 *   RECORDINGS_BASE_URL       https://recordings.onecocreation.com
 * Off means: no Record button, no indicator, the ingest door answers 503,
 * nothing is stored. So merging this before the kit is installed is harmless.
 */

export function recordingsEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return Boolean(env.RECORDINGS_INGEST_SECRET && env.RECORDINGS_LINK_SECRET && env.RECORDINGS_BASE_URL);
}

/* ── the webhook signature ──────────────────────────────────────────────
 * Headers: X-OC-Timestamp: <unix seconds>
 *          X-OC-Signature: v1=<hex HMAC-SHA256(secret, `${ts}.${rawBody}`)>
 * Replay protection: the timestamp must be within ±INGEST_WINDOW_SEC of now,
 * AND each signature is accepted once (a nonce key that outlives the window).
 */
export const INGEST_WINDOW_SEC = 300;

export function signIngest(secret: string, ts: string, rawBody: string): string {
  return "v1=" + createHmac("sha256", secret).update(`${ts}.${rawBody}`).digest("hex");
}

export type IngestCheck = { ok: true } | { ok: false; status: number; reason: string };

export function verifyIngest(
  secret: string,
  rawBody: string,
  tsHeader: string | null,
  sigHeader: string | null,
  nowSec: number,
): IngestCheck {
  if (!secret) return { ok: false, status: 503, reason: "recordings are off" };
  if (!tsHeader || !sigHeader) return { ok: false, status: 401, reason: "unsigned" };
  if (!/^\d{9,11}$/.test(tsHeader)) return { ok: false, status: 401, reason: "bad timestamp" };
  if (Math.abs(nowSec - Number(tsHeader)) > INGEST_WINDOW_SEC) return { ok: false, status: 401, reason: "stale timestamp" };
  const want = Buffer.from(signIngest(secret, tsHeader, rawBody));
  const got = Buffer.from(sigHeader);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return { ok: false, status: 401, reason: "bad signature" };
  return { ok: true };
}

/* ── the playback link (nginx secure_link) ──────────────────────────────
 * nginx: secure_link $arg_md5,$arg_expires;
 *        secure_link_md5 "$secure_link_expires$uri $oc_rec_secret";
 * md5 = base64url(md5(`${expires}${uri} ${secret}`)) with no "=" padding.
 * MD5 is nginx's built-in here (no njs); the secret plus a short expiry is
 * what protects the file, not collision resistance.
 */
export const PLAYBACK_TTL_SEC = 6 * 60 * 60;

export function recordingPath(file: string): string | null {
  const p = "/" + file.replace(/^\/+/, "");
  return /^\/\d{4}\/[A-Za-z0-9._-]+\.mp4$/.test(p) ? p : null;
}

export function signPlaybackUrl(baseUrl: string, file: string, secret: string, expiresAtSec: number): string | null {
  const uri = recordingPath(file);
  if (!uri || !secret || !baseUrl) return null;
  const md5 = createHash("md5").update(`${expiresAtSec}${uri} ${secret}`).digest("base64url");
  return `${baseUrl.replace(/\/+$/, "")}${uri}?md5=${md5}&expires=${expiresAtSec}`;
}

/** The one call the archive (lane oc-class-archive) needs: a link that
 *  plays for PLAYBACK_TTL_SEC. Null while the flag is off. */
export function playbackUrl(file: string, nowSec = Math.floor(Date.now() / 1000)): string | null {
  if (!recordingsEnabled()) return null;
  return signPlaybackUrl(process.env.RECORDINGS_BASE_URL!, file, process.env.RECORDINGS_LINK_SECRET!, nowSec + PLAYBACK_TTL_SEC);
}

/* ── the payload ──────────────────────────────────────────────────────── */
export interface IngestPayload {
  v: 1;
  room: string;
  file: string;
  size: number;
  duration: number | null;
  url: string;
  recordedAt: string;
  sessionId: string;
  test?: boolean;
}

export function parseIngest(raw: string): IngestPayload | null {
  let d: unknown;
  try {
    d = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!d || typeof d !== "object") return null;
  const o = d as Record<string, unknown>;
  if (o.v !== 1 || typeof o.room !== "string" || typeof o.file !== "string" || typeof o.url !== "string") return null;
  if (typeof o.size !== "number" || !(o.duration === null || typeof o.duration === "number")) return null;
  if (typeof o.recordedAt !== "string" || Number.isNaN(Date.parse(o.recordedAt))) return null;
  if (!o.test && !recordingPath(o.file)) return null;
  return {
    v: 1,
    room: o.room.slice(0, 120),
    file: o.file,
    size: o.size,
    duration: o.duration as number | null,
    url: o.url,
    recordedAt: o.recordedAt,
    sessionId: typeof o.sessionId === "string" ? o.sessionId.slice(0, 120) : "",
    test: o.test === true,
  };
}

/** The site's room slugs — the same derivation live.ts's slugOfRoom() and
 *  /rooms/[slug] use (not imported from live.ts: it pulls in the mail rail,
 *  and this file is on a webhook path). Hidden rooms included: a hidden
 *  room can still be recorded. */
export function knownRoomSlugs(): string[] {
  return ROOMS.map((r) => r.id.slice(1, r.id.indexOf(":")));
}

const HEX_TAIL = /-[0-9a-f]{16}$/;

/** Jitsi room name -> the site's room slug.
 *
 *  Since #215 the call is `onecocreation-heart-field-<16 hex>` (an HMAC of
 *  SEAT_SECRET, live-call-name.ts), so stripping the prefix alone filed a
 *  Heart Field recording under `heart-field-<hex>`, where the class desk's
 *  "attach a site recording" picker (recordingsForRoom("heart-field")) never
 *  looks. Now, in order:
 *   1. exact match against every known room's secret call name (the same
 *      helper the room page and /live use), or its old guessable name;
 *   2. strip the prefix AND a trailing `-<16 hex>` (a rotated secret, an
 *      unlisted room) — the hex never stays in a slug;
 *   3. a room outside the site's prefix keeps its full name (still stored,
 *      keyed by it). */
export function slugFromJitsiRoom(
  room: string,
  space = SPACE_NAME,
  secret: string | null | undefined = process.env.SEAT_SECRET,
  slugs: string[] = knownRoomSlugs(),
): string {
  // accepts the space ("onecocreation") or the old prefix form ("onecocreation-")
  const ns = space.trim().replace(/-+$/, "") || "onecocreation";
  const prefix = `${ns}-`;
  const r = room.trim().toLowerCase();
  for (const slug of slugs) {
    if (r === liveCallRoomName(ns, slug, secret) || r === `${prefix}${slug}`) return slug;
  }
  if (!r.startsWith(prefix)) return r;
  const rest = r.slice(prefix.length).replace(HEX_TAIL, "");
  return rest || r;
}

/** The one key a pre-fix ingest could have written for a site room: the
 *  secret call name minus the prefix (`heart-field-<hex>`). Null when there
 *  is no secret (then the old code already filed it under the slug). */
function legacyHexSlug(slug: string, space = SPACE_NAME, secret: string | null | undefined = process.env.SEAT_SECRET): string | null {
  const ns = space.trim() || "onecocreation";
  const name = liveCallRoomName(ns, slug, secret);
  const bare = `${ns}-${slug}`;
  return name === bare ? null : name.slice(ns.length + 1);
}

/* ── the store ────────────────────────────────────────────────────────
 * Generic, keyed by room + time, so a class page can claim a recording
 * later. THE CLASS HOOK (lane oc-class-archive): call
 * `recordingsForRoom(slug)` and pick the entry whose recordedAt falls
 * inside the class's start..end window; `playbackUrl(entry.file)` gives the
 * link. Nothing here knows about classes yet, on purpose.
 * Vault (KV REST / redis) in production; data/recordings.json in dev and
 * tests; refuses in production with no vault (an ephemeral disk would lie).
 */
export interface RecordingEntry {
  room: string;
  slug: string;
  file: string;
  size: number;
  duration: number | null;
  recordedAt: string;
  receivedAt: string;
  sessionId: string;
  /** block 980,0xx: the class this was recorded in (Love went live from
   *  that class's page). Absent when the room was opened on its own. */
  classId?: string;
}

/** The live session ↔ class tie for one room: set when Love goes live from
 *  a class page, closed (`untilMs`) when she ends. */
export interface ClassTie {
  classId: string;
  fromMs: number;
  untilMs: number | null;
}

/** How early a recording may start before the Go live press and still
 *  belong to the class (Love can press Record a beat before Go live). */
export const TIE_LEAD_MS = 10 * 60_000;

/** PURE: the class a recording that STARTED at `recordedAtMs` belongs to,
 *  or null. Inside [fromMs - lead, untilMs] (an open tie runs to now). */
export function classForRecording(tie: ClassTie | null, recordedAtMs: number, nowMs = Date.now()): string | null {
  if (!tie || !Number.isFinite(recordedAtMs)) return null;
  const until = tie.untilMs ?? nowMs;
  return recordedAtMs >= tie.fromMs - TIE_LEAD_MS && recordedAtMs <= until ? tie.classId : null;
}
export interface LiveRecording {
  on: boolean;
  sinceMs: number;
}

const ROOM_KEY = (slug: string) => `recordings:room:${slug}`;
const LIVE_KEY = (slug: string) => `recordings:live:${slug}`;
const TIE_KEY = (slug: string) => `recordings:tie:${slug}`;
const NONCE_KEY = (sig: string) => `recordings:nonce:${sig.slice(3, 35)}`;
const MAX_PER_ROOM = 500;
const fileStore = () => path.join(process.cwd(), "data", "recordings.json");

function storeRefuses(): boolean {
  return !vaultConfigured() && (process.env.VERCEL === "1" || process.env.NODE_ENV === "production");
}

async function fileDoc(): Promise<Record<string, { v: string; exp?: number }>> {
  try {
    return JSON.parse(await fs.readFile(fileStore(), "utf8"));
  } catch {
    return {};
  }
}
async function fileSave(doc: Record<string, { v: string; exp?: number }>): Promise<void> {
  await fs.mkdir(path.dirname(fileStore()), { recursive: true });
  await fs.writeFile(fileStore() + ".tmp", JSON.stringify(doc), "utf8");
  await fs.rename(fileStore() + ".tmp", fileStore());
}

async function get(k: string): Promise<string | null> {
  if (storeRefuses()) throw new Error("recordings: vault not configured in production");
  if (vaultConfigured()) {
    const r = await vaultCommand(["GET", k]);
    return typeof r?.result === "string" ? r.result : null;
  }
  const e = (await fileDoc())[k];
  return e && (e.exp == null || Date.now() < e.exp) ? e.v : null;
}
async function set(k: string, v: string): Promise<void> {
  if (storeRefuses()) throw new Error("recordings: vault not configured in production");
  if (vaultConfigured()) {
    await vaultCommand(["SET", k, v]);
    return;
  }
  const d = await fileDoc();
  d[k] = { v };
  await fileSave(d);
}
/** true = taken now (was absent). */
async function setOnce(k: string, ttlSec: number): Promise<boolean> {
  if (storeRefuses()) throw new Error("recordings: vault not configured in production");
  if (vaultConfigured()) return (await vaultCommand(["SET", k, "1", "NX", "EX", ttlSec]))?.result === "OK";
  const d = await fileDoc();
  const e = d[k];
  if (e && (e.exp == null || Date.now() < e.exp)) return false;
  d[k] = { v: "1", exp: Date.now() + ttlSec * 1000 };
  await fileSave(d);
  return true;
}

/** A signature is spent once; it outlives the timestamp window. */
export async function spendNonce(sig: string): Promise<boolean> {
  return setOnce(NONCE_KEY(sig), INGEST_WINDOW_SEC * 2 + 60);
}

function parseList(raw: string | null): RecordingEntry[] {
  if (!raw) return [];
  try {
    const d = JSON.parse(raw);
    return Array.isArray(d) ? (d as RecordingEntry[]) : [];
  } catch {
    return [];
  }
}

export async function recordingsForRoom(slug: string): Promise<RecordingEntry[]> {
  const list = parseList(await get(ROOM_KEY(slug)));
  /* read-merge (block 979,3xx): anything a pre-fix ingest filed under
     `recordings:room:<slug>-<hex>` reads as this room. The next fileRecording
     writes the merged list under the clean key. */
  const legacy = knownRoomSlugs().includes(slug) ? legacyHexSlug(slug) : null;
  if (!legacy) return list;
  const old = parseList(await get(ROOM_KEY(legacy)));
  if (!old.length) return list;
  const seen = new Set(list.map((e) => e.file));
  const merged = [...list, ...old.filter((e) => !seen.has(e.file)).map((e) => ({ ...e, slug }))];
  return merged.sort((a, b) => b.recordedAt.localeCompare(a.recordedAt)).slice(0, MAX_PER_ROOM);
}

/** "stored" = new; "duplicate" = this file was already filed (the box retried). */
export async function fileRecording(p: IngestPayload, now = new Date()): Promise<"stored" | "duplicate"> {
  const slug = slugFromJitsiRoom(p.room);
  const list = await recordingsForRoom(slug);
  if (list.some((e) => e.file === p.file)) return "duplicate";
  const entry: RecordingEntry = {
    room: p.room,
    slug,
    file: recordingPath(p.file)!.slice(1),
    size: p.size,
    duration: p.duration,
    recordedAt: p.recordedAt,
    receivedAt: now.toISOString(),
    sessionId: p.sessionId,
  };
  const tied = classForRecording(await getClassTie(slug).catch(() => null), Date.parse(p.recordedAt), now.getTime());
  if (tied) entry.classId = tied;
  const next = [entry, ...list].sort((a, b) => b.recordedAt.localeCompare(a.recordedAt)).slice(0, MAX_PER_ROOM);
  await set(ROOM_KEY(slug), JSON.stringify(next));
  // a finished file means the recording in that room has ended
  await setLive(slug, false, now.getTime());
  return "stored";
}

export async function getLive(slug: string): Promise<LiveRecording> {
  const raw = await get(LIVE_KEY(slug));
  if (!raw) return { on: false, sinceMs: 0 };
  try {
    const d = JSON.parse(raw) as LiveRecording;
    // a forgotten "on" (no Stop, no file) fades after the box's own 4-hour cap + margin
    if (d.on && Date.now() - d.sinceMs > 5 * 60 * 60 * 1000) return { on: false, sinceMs: 0 };
    return d;
  } catch {
    return { on: false, sinceMs: 0 };
  }
}

export async function setLive(slug: string, on: boolean, nowMs = Date.now()): Promise<LiveRecording> {
  const v: LiveRecording = { on, sinceMs: on ? nowMs : 0 };
  await set(LIVE_KEY(slug), JSON.stringify(v));
  return v;
}

export const ROOM_SLUG_RE = /^[a-z0-9-]{1,80}$/;

/* ── the class tie (block 980,0xx) ────────────────────────────────────── */

export async function getClassTie(slug: string): Promise<ClassTie | null> {
  const raw = await get(TIE_KEY(slug));
  if (!raw) return null;
  try {
    const d = JSON.parse(raw) as ClassTie;
    return typeof d?.classId === "string" && typeof d.fromMs === "number" ? { classId: d.classId, fromMs: d.fromMs, untilMs: typeof d.untilMs === "number" ? d.untilMs : null } : null;
  } catch {
    return null;
  }
}

/** Go live from a class page: recordings from now on belong to it. */
export async function startClassTie(slug: string, classId: string, nowMs = Date.now()): Promise<ClassTie> {
  const tie: ClassTie = { classId, fromMs: nowMs, untilMs: null };
  await set(TIE_KEY(slug), JSON.stringify(tie));
  return tie;
}

/** End (or Go live from the room itself): the open tie closes at `nowMs`.
 *  A recording Jibri files AFTER this (it finishes uploading later) still
 *  matches, because the match is on when the recording STARTED. */
export async function endClassTie(slug: string, nowMs = Date.now()): Promise<void> {
  const tie = await getClassTie(slug);
  if (!tie || tie.untilMs !== null) return;
  await set(TIE_KEY(slug), JSON.stringify({ ...tie, untilMs: nowMs }));
}
