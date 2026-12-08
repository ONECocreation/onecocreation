import { NextResponse } from "next/server";
import { createHmac } from "crypto";
import { memberFromRequest } from "@/lib/member-auth";
import {
  mxidForSubject,
  mxidForKeyedMember,
  mxidForHashedSubject,
  localpartOf,
  botUserId,
  ensureDisplayName,
  roomsForMember,
  ensureInvited,
  matrixConfigured,
} from "@/lib/matrix";
import { getEntry } from "@/lib/registry";
import { normalizeNpub } from "@/lib/entitlement";
import { tierForSubject } from "@/lib/member-tier";
import { memberRoomName } from "@/lib/member-call-name";
import { displayNameNeedsReplacing } from "@/lib/call-name";

export const dynamic = "force-dynamic";

/**
 * THE MATRIX DOOR (run book C2): a signed-in member walks in, and an
 * account on Love's homeserver walks out — born on first login, same soul
 * every time after. The JWT (shared secret with Synapse) is minted here,
 * lives five minutes, and never touches the client; only the resulting
 * Matrix access token does.
 *
 * Self-healing joins: any tier room the member is invited to gets joined
 * on the way through, so C3's server-side invites become memberships the
 * moment the member next opens a room.
 */

const HOMESERVER = (process.env.MATRIX_HOMESERVER ?? "https://matrix.onecocreation.com").replace(/\/$/, "");

function b64url(buf: Buffer): string {
  return buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function mintJwt(localpart: string, secret: string): string {
  const now = Math.floor(Date.now() / 1000);
  const head = b64url(Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })));
  const body = b64url(Buffer.from(JSON.stringify({ sub: localpart, iat: now, exp: now + 300 })));
  const sig = b64url(createHmac("sha256", secret).update(`${head}.${body}`).digest());
  return `${head}.${body}.${sig}`;
}

export async function POST(request: Request) {
  const fren = memberFromRequest(request);
  if (!fren) return NextResponse.json({ ok: false, reason: "sign in first (email or key)" }, { status: 401 });

  const secret = process.env.MATRIX_OCC_JWT_SECRET;
  if (!secret) return NextResponse.json({ ok: false, reason: "matrix login not configured" }, { status: 503 });

  const subject = `${fren.handle}@${fren.space}`;
  let mxid = mxidForSubject(subject);

  /* ONE HUMAN = ONE MXID (T-133, 0018.06.17 a₿): the bot seat is the bot's
     alone. A member whose handle collides with it (the Admiral's adminpacman
     — his post came out wearing "Love") gets their OWN account, derived from
     their registry key when the board knows it, from a subject hash when it
     doesn't. Love's account is Love's; nothing here ever derives to it. */
  const bot = matrixConfigured() ? await botUserId() : null;
  if (bot && localpartOf(mxid) === localpartOf(bot)) {
    let hex: string | null = null;
    if (fren.space !== "email") {
      try {
        hex = normalizeNpub((await getEntry(fren.handle, fren.space))?.npub);
      } catch { /* registry unreadable — the hash door below still holds */ }
    }
    mxid = hex ? mxidForKeyedMember(hex) : mxidForHashedSubject(subject);
  }
  const localpart = localpartOf(mxid);

  const res = await fetch(`${HOMESERVER}/_matrix/client/v3/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    cache: "no-store",
    body: JSON.stringify({
      type: "org.matrix.login.jwt",
      token: mintJwt(localpart, secret),
      initial_device_display_name: "One Cocreation (the site)",
    }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    access_token?: string; user_id?: string; device_id?: string; errcode?: string; error?: string;
  };
  if (!res.ok || !data.access_token) {
    return NextResponse.json(
      { ok: false, reason: data.errcode ? `${data.errcode}: ${data.error ?? ""}` : "homeserver refused" },
      { status: 502 },
    );
  }

  // the name on the door (T-133, Heart Field phase 1 item 6): the member's
  // CHOSEN name — a key member's tag, an email member's profile name —
  // never their email (it used to be `fren.handle`, which IS the email
  // address for an email member, so the chat showed it). Set when the
  // account has none; replaced when the one it has is an email or its
  // local part (repairing every account named before this), and for an
  // email member when it no longer matches their profile name. A key
  // member's own Matrix-set name is still never overwritten. A courtesy
  // like the joins, never a blocker.
  try {
    const roomName = await memberRoomName(fren);
    await ensureDisplayName(HOMESERVER, data.access_token, mxid, roomName, (current) =>
      displayNameNeedsReplacing(current, roomName, fren),
    );
  } catch { /* the room still opens; the chat's own label rule stands in */ }

  // walk through every door open to this soul: `all` rooms for ANY member
  // (the free Community Circle), tier rooms for package holders. The bot
  // seats the invite, the member steps through — both idempotent.
  const joined: string[] = [];
  if (matrixConfigured()) {
    try {
      const tier = await tierForSubject(subject);
      const open = roomsForMember(tier);
      await ensureInvited(mxid, open);
      for (const room of open) {
        const j = await fetch(
          `${HOMESERVER}/_matrix/client/v3/join/${encodeURIComponent(room.id)}`,
          { method: "POST", headers: { Authorization: `Bearer ${data.access_token}`, "Content-Type": "application/json" }, body: "{}", cache: "no-store" },
        );
        if (j.ok) joined.push(room.id);
      }
    } catch { /* joins are a courtesy on the way through, never a blocker */ }
  }

  return NextResponse.json({
    ok: true,
    homeserver: HOMESERVER,
    userId: data.user_id,
    accessToken: data.access_token,
    deviceId: data.device_id,
    joined,
  });
}
