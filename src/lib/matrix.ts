import { createHash } from "crypto";
import { chatLabel } from "./call-name.ts";
import { cache } from "react";
import { tierSatisfies, type Tier } from "./entitlement";
import { ROOMS, type MatrixRoom } from "./matrix-rooms";
export { ROOMS, type MatrixRoom } from "./matrix-rooms";

/**
 * MATRIX — classes and community, tier-gated, wired to a real homeserver.
 *
 * Same split as entitlement.ts: ROOMS is One Cocreation's CONTENT, everything
 * below it is framework-shaped mechanism that reads ROOMS as config.
 *
 * ⛔ A PER-CLONE BOT, NEVER A SYNAPSE ADMIN TOKEN (storefront-framework.md,
 * Module 4). An admin token on a shared homeserver is a fleet-wide blast
 * radius: this clone could deactivate another community's members. The bot is
 * an ordinary account holding elevated power ONLY inside Love's rooms, so the
 * worst it can do is misbehave in Love's own space. The old stub asked for
 * MATRIX_ADMIN_TOKEN; that env name is deliberately gone.
 *
 * ⛔ INVITES ISSUE SERVER-SIDE FROM THE SETTLED FLIP ONLY. There is no
 * client-triggered "claim my invite" route — that would be a free door.
 *
 * ⚠ ROOM CREATION IS NOT DONE HERE. Every gated room must be created by a
 * script with settings that are one-way doors — encryption OFF with
 * history_visibility: shared (Element defaults private rooms to E2EE, which
 * can never be undone and would deny pre-join history to someone who buys
 * tier C after three classes are posted), join_rule: invite rather than the
 * space-restricted default, and m.federate: false so paid media is not
 * permanently replicated to remote servers a kick cannot claw back.
 */

export function roomsForTier(tier: Tier): MatrixRoom[] {
  return ROOMS.filter((r) => r.minTier === "all" || tierSatisfies(tier, r.minTier));
}

/** Every room open to a member holding `tier` — null tier = the free
 *  Community Circle, which still opens every `all` room. */
export function roomsForMember(tier: Tier | null): MatrixRoom[] {
  return tier ? roomsForTier(tier) : ROOMS.filter((r) => r.minTier === "all");
}

/** Bot-invite a member to specific rooms (already-inside counts as done).
 *  The free-member half of the gate: `all` rooms open at login, not at
 *  purchase — a Community Circle soul has no settle event to ride. */
export async function ensureInvited(mxid: string, rooms: MatrixRoom[]): Promise<RoomOutcome[]> {
  const out: RoomOutcome[] = [];
  for (const room of rooms) {
    const id = await resolveRoom(room.id);
    if (!id) {
      out.push({ room: room.id, ok: false, reason: "room not found on the homeserver" });
      continue;
    }
    const res = await call("POST", `/rooms/${encodeURIComponent(id)}/invite`, { user_id: mxid });
    if (res.ok) out.push({ room: room.id, ok: true });
    else if (/already in the room|already invited|already joined/i.test(res.reason)) {
      out.push({ room: room.id, ok: true, already: true });
    } else out.push({ room: room.id, ok: false, reason: res.reason });
  }
  return out;
}

/* ── the homeserver ─────────────────────────────────────────────────────── */

function config(): { base: string; token: string } | null {
  // Love's OWN homeserver is the default now (0018.05.16 — the VPS run made
  // it real). The bot seat is adminpacman: an ordinary account that is room
  // creator/PL100 in Love's rooms — on a single-tenant homeserver the
  // per-clone-bot law and this token describe the same blast radius.
  const base = (process.env.MATRIX_HOMESERVER ?? "https://matrix.onecocreation.com").replace(/\/$/, "");
  const token = process.env.MATRIX_BOT_TOKEN ?? process.env.MATRIX_OCC_ADMIN_TOKEN;
  return base && token ? { base, token } : null;
}

/** The member's matrix id, derived — never asked for. Email members read as
 *  pac.at.onecocreation.com; key members keep their handle. */
export function mxidForSubject(subject: string): string {
  const [handle, space] = subject.includes("@")
    ? [subject.slice(0, subject.lastIndexOf("@")), subject.slice(subject.lastIndexOf("@") + 1)]
    : [subject, ""];
  const local = (space === "email" ? handle.replace(/@/g, ".at.") : handle)
    .toLowerCase()
    .replace(/[^a-z0-9._=\/-]/g, "-");
  return `@${local}:${matrixServerName()}`;
}

/** The homeserver's own name as the mxids carry it (matrix. prefix and
 *  scheme stripped — the derivation mxidForSubject has always used). */
export function matrixServerName(): string {
  return (process.env.MATRIX_HOMESERVER ?? "https://matrix.onecocreation.com")
    .replace(/^https?:\/\/matrix\./, "").replace(/^https?:\/\//, "").replace(/\/$/, "");
}

/** `@ada:onecocreation.com` → `ada`. */
export function localpartOf(mxid: string): string {
  return mxid.slice(1, mxid.indexOf(":"));
}

/**
 * The bot seat's own user id on the homeserver, asked once (whoami, bot
 * token) and cached for the process. This is the one account no member
 * session may ever land on — the T-133 collision (0018.06.17 a₿): a member
 * handle equal to the bot's localpart minted a JWT straight INTO the bot
 * account, and the room read the Admiral's words as the house's voice.
 */
let botId: string | null | undefined;
export async function botUserId(): Promise<string | null> {
  if (botId !== undefined) return botId;
  const res = await call("GET", "/account/whoami");
  const id = res.ok ? (res.data as { user_id?: string }).user_id : null;
  botId = typeof id === "string" && isMxid(id) ? id : null;
  return botId;
}

/**
 * A member's OWN mxid when the plain derivation would land on the bot seat.
 * Key members derive from their npub hex — stable, and theirs alone; Love's
 * account serves Love alone, and the bot account stays the bot.
 */
export function mxidForKeyedMember(npubHex: string): string {
  const hex = npubHex.toLowerCase().replace(/[^a-z0-9]/g, "");
  return `@key-${hex.slice(0, 32)}:${matrixServerName()}`;
}

/** The same escape hatch for a keyless collision (the colliding handles are
 *  RESERVED, so this "should never happen" — but derive-or-dash: a hash of
 *  the full subject, never the bot's name). */
export function mxidForHashedSubject(subject: string): string {
  const digest = createHash("sha256").update(subject).digest("hex");
  return `@member-${digest.slice(0, 24)}:${matrixServerName()}`;
}

/**
 * Set the homeserver display name from the member's handle — ONCE, only
 * when the account carries none. A name the member set themselves is never
 * overwritten. Rides the MEMBER's own access token: their account, their
 * name, no bot privilege in the path.
 */
export async function ensureDisplayName(
  homeserver: string,
  accessToken: string,
  mxid: string,
  name: string,
  /** Heart Field phase 1 (item 6): when may a name ALREADY on the account
   *  be replaced? Absent = never (the T-133 rule). The login route passes
   *  "it isn't fit to show" (an email, an email's local part) and, for an
   *  email member, "it isn't their current profile name" — the site is
   *  the only place an email member names themself. */
  replace?: (current: string) => boolean,
): Promise<{ ok: true; set: boolean } | { ok: false; reason: string }> {
  const base = homeserver.replace(/\/$/, "");
  const url = `${base}/_matrix/client/v3/profile/${encodeURIComponent(mxid)}/displayname`;
  try {
    const cur = await fetch(url, { headers: { Authorization: `Bearer ${accessToken}` }, cache: "no-store" });
    if (cur.ok) {
      const data = (await cur.json().catch(() => ({}))) as { displayname?: unknown };
      if (typeof data.displayname === "string" && data.displayname.trim()) {
        if (!replace || !replace(data.displayname) || data.displayname === name) return { ok: true, set: false };
      }
    }
    const put = await fetch(url, {
      method: "PUT",
      headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ displayname: name }),
      cache: "no-store",
    });
    return put.ok ? { ok: true, set: true } : { ok: false, reason: `http ${put.status}` };
  } catch (err) {
    return { ok: false, reason: err instanceof Error ? err.message : "network error" };
  }
}

export function matrixConfigured(): boolean {
  return config() !== null;
}

async function call(
  method: "GET" | "POST" | "PUT",
  path: string,
  body?: unknown,
): Promise<{ ok: true; data: unknown } | { ok: false; reason: string }> {
  const cfg = config();
  if (!cfg) return { ok: false, reason: "matrix not configured" };
  try {
    const res = await fetch(`${cfg.base}/_matrix/client/v3${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${cfg.token}`,
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      cache: "no-store",
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = data as { errcode?: string; error?: string };
      return { ok: false, reason: err.errcode ? `${err.errcode}: ${err.error ?? ""}` : `http ${res.status}` };
    }
    return { ok: true, data };
  } catch (err) {
    return { ok: false, reason: err instanceof Error ? err.message : "network error" };
  }
}

/** Alias (#room:server) → internal room id (!abc:server). */
async function resolveRoom(alias: string): Promise<string | null> {
  const res = await call("GET", `/directory/room/${encodeURIComponent(alias)}`);
  if (!res.ok) return null;
  const id = (res.data as { room_id?: string }).room_id;
  return typeof id === "string" ? id : null;
}

export interface RoomOutcome {
  room: string;
  ok: boolean;
  /** already in the room — a success, not a failure */
  already?: boolean;
  reason?: string;
}

/**
 * Invite a member to every room their tier opens.
 *
 * Per-room outcomes rather than one throw: a member who is already in three
 * rooms and new to two must end up in all five, and one missing room must not
 * cost them the rest. Callers log the failures — the console's reconcile view
 * is what turns "settled but ungranted" into something Love can act on.
 */
export async function inviteToTierRooms(mxid: string, tier: Tier): Promise<RoomOutcome[]> {
  if (!matrixConfigured()) {
    return roomsForTier(tier).map((r) => ({ room: r.id, ok: false, reason: "matrix not configured" }));
  }
  const out: RoomOutcome[] = [];
  for (const room of roomsForTier(tier)) {
    const id = await resolveRoom(room.id);
    if (!id) {
      out.push({ room: room.id, ok: false, reason: "room not found on the homeserver" });
      continue;
    }
    const res = await call("POST", `/rooms/${encodeURIComponent(id)}/invite`, { user_id: mxid });
    if (res.ok) {
      out.push({ room: room.id, ok: true });
    } else if (/M_FORBIDDEN/.test(res.reason) && /already/i.test(res.reason)) {
      out.push({ room: room.id, ok: true, already: true });
    } else {
      out.push({ room: room.id, ok: false, reason: res.reason });
    }
  }
  return out;
}

/**
 * The other half of the gate, and it ships at the same time as the grant.
 * Refund, dispute, or expiry → the member comes out of the gated rooms.
 * Community rooms marked `all` are left alone unless `everything` is set.
 */
export async function removeFromTierRooms(
  mxid: string,
  opts?: { everything?: boolean; reason?: string },
): Promise<RoomOutcome[]> {
  if (!matrixConfigured()) {
    return [{ room: "*", ok: false, reason: "matrix not configured" }];
  }
  const targets = opts?.everything ? ROOMS : ROOMS.filter((r) => r.minTier !== "all");
  const out: RoomOutcome[] = [];
  for (const room of targets) {
    const id = await resolveRoom(room.id);
    if (!id) {
      out.push({ room: room.id, ok: false, reason: "room not found on the homeserver" });
      continue;
    }
    const res = await call("POST", `/rooms/${encodeURIComponent(id)}/kick`, {
      user_id: mxid,
      reason: opts?.reason ?? "membership ended",
    });
    // not in the room is the state we wanted anyway
    out.push(
      res.ok
        ? { room: room.id, ok: true }
        : /not in the room|M_FORBIDDEN/i.test(res.reason)
          ? { room: room.id, ok: true, already: true }
          : { room: room.id, ok: false, reason: res.reason },
    );
  }
  return out;
}

/** Does this look like a matrix id? Cheap shape check before we spend a call. */
export function isMxid(v: string): boolean {
  return /^@[^:\s]+:[^:\s]+$/.test(v);
}

/**
 * Post a plain-text message into a room, as the bot (TASK-37/S40 lane 1 —
 * the announce). The alias comes from ROOMS, never free-form: callers
 * validate upstream, so a typo here meets "room not found", not a new door.
 * Used for Love's opening word when a class room opens and the goodbye when
 * it rests; members already inside see it on RoomView's next poll.
 */
export async function postToRoom(
  alias: string,
  body: string,
): Promise<{ ok: true; eventId?: string } | { ok: false; reason: string }> {
  const id = await resolveRoom(alias);
  if (!id) return { ok: false, reason: "room not found on the homeserver" };
  const txn = `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  const res = await call("PUT", `/rooms/${encodeURIComponent(id)}/send/m.room.message/${encodeURIComponent(txn)}`, {
    msgtype: "m.text",
    body,
  });
  if (!res.ok) return { ok: false, reason: res.reason };
  const eventId = (res.data as { event_id?: string }).event_id;
  return { ok: true, eventId };
}

/**
 * Pin (or clear) the room's single pinned-message state
 * (`m.room.pinned_events`) — Love's Desk Day altitude's "pinned welcome"
 * rail (room-pins.ts). The bot holds PL100 in Love's own rooms (room
 * creator — see the file header), which is well above the default
 * state_default of 50 that `m.room.pinned_events` requires, so this rides
 * the same call() plumbing as postToRoom rather than needing a wider
 * token. Always replaces the room's pin list with AT MOST one event id —
 * Love's Desk never asks for a stack of pins.
 */
export async function setRoomPinnedEvent(
  alias: string,
  eventId: string | null,
): Promise<{ ok: true } | { ok: false; reason: string }> {
  const id = await resolveRoom(alias);
  if (!id) return { ok: false, reason: "room not found on the homeserver" };
  const res = await call("PUT", `/rooms/${encodeURIComponent(id)}/state/m.room.pinned_events`, {
    pinned: eventId ? [eventId] : [],
  });
  return res.ok ? { ok: true } : { ok: false, reason: res.reason };
}

/**
 * The room's joined-member count + display names, read with the BOT's own
 * session (it is already a member of every one of Love's rooms) — no
 * per-visitor login round trip needed, which is why this is safe to call
 * from an operator-only server route. `joined_members` hands back a
 * display_name per user in the SAME call, so honest names ride along for
 * free. TASK-160 (0018.06.17 a₿ · block 966,055): presence is now read too
 * — the homeserver's own `/presence/{userId}/status` with the bot's token,
 * one bounded batch (the bot shares every room with every joined soul, so
 * the server answers — the exact endpoint T-149's RoomPresence reads with a
 * member's token). A soul the server won't speak for (presence disabled,
 * lookup refused) carries `null` — never an invented dot. The online
 * FILTER stays client-side (RoomPresence's exported soulsOnline/isOnline)
 * so the desk and the room share one honest rule.
 */
export interface RoomPresenceInfo {
  presence?: string;
  last_active_ago?: number;
}

/** Presence is asked for at most this many souls per call — a big room
 *  costs one bounded batch, never an unbounded fan-out (RoomPresence's
 *  PRESENCE_CAP, same bound). */
const ROSTER_PRESENCE_CAP = 24;

export async function roomRoster(
  alias: string,
): Promise<
  | {
      ok: true;
      count: number;
      names: string[];
      joined: Record<string, { display_name?: string }>;
      presence: Record<string, RoomPresenceInfo | null>;
    }
  | { ok: false; reason: string }
> {
  const id = await resolveRoom(alias);
  if (!id) return { ok: false, reason: "room not found on the homeserver" };
  const res = await call("GET", `/rooms/${encodeURIComponent(id)}/joined_members`);
  if (!res.ok) return { ok: false, reason: res.reason };
  const joined = (res.data as { joined?: Record<string, { display_name?: string }> }).joined ?? {};
  const names = Object.entries(joined).map(
    /* Heart Field phase 1 (item 6): the same never-an-email label the room shows */
    ([mxid, info]) => chatLabel(info.display_name || null, mxid),
  );
  /* one bounded presence batch over the joined list; a refused lookup is
     null, and souls past the cap simply carry no presence (the desk reads
     that as "the server won't say", never as offline-or-online) */
  const answers = await Promise.all(
    Object.keys(joined).slice(0, ROSTER_PRESENCE_CAP).map(async (mxid) => {
      const p = await call("GET", `/presence/${encodeURIComponent(mxid)}/status`);
      return [mxid, p.ok ? (p.data as RoomPresenceInfo) : null] as const;
    }),
  );
  return { ok: true, count: names.length, names, joined, presence: Object.fromEntries(answers) };
}

/* ── TASK-184 (0018.06.18 a₿ · the 429 hunt) — the ONLY change this lane ──
   makes to matrix.ts, additive per the OWNS: a per-request cached roster
   read. The three-room page asks for the roster ONCE per open
   (rooms/[slug]/page.tsx) and React's cache() dedupes any second ask inside
   the same request — before this, every vantage mount fired its OWN
   member-token burst (login → directory → joined_members → up to 24
   presence GETs), which is what the homeserver's per-IP/per-token rate
   limit answered with 429 on the Clair Senses Sanctuary. */
export const rosterForRequest = cache(roomRoster);
