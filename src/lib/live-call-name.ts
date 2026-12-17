import { createHmac } from "crypto";

/**
 * THE ROOM CALL'S NAME (Heart Field phase 1, item 5). Before this, every
 * room's Jitsi call was `onecocreation-<slug>` (live.ts's liveRoomName):
 * fixed and easy to guess, so anyone could open
 * meet.onecocreation.com/onecocreation-heart-field from outside the site
 * once Love was in.
 *
 * Now the name carries a 16-hex HMAC of the site's own SEAT_SECRET (the
 * same secret member sessions, the operator seat and the studio key ride —
 * no new env), scoped to the tenant (the space) and the room, under its
 * own label so it can never collide with another use of that secret:
 *
 *     onecocreation-heart-field-<16 hex>
 *
 * SERVER-ONLY. The room page hands it down only to a signed-in visitor the
 * room's gate admits (door "open"); /live does the same. Rotating the
 * label (`live-call:v1:` → `v2`) moves every room to a fresh name without
 * touching SEAT_SECRET.
 *
 * DERIVE-OR-DASH: no SEAT_SECRET (local dev, a fixture) → the old guessable
 * name, so a dev box still has a call. Production always has the secret.
 * The old name is NOT kept working on purpose: nobody was live when this
 * shipped (/api/live read live:false), and Jitsi rooms are made on first
 * join, so the old address simply becomes an empty room.
 */
export const LIVE_CALL_LABEL = "live-call:v1";

export function liveCallRoomName(space: string, slug: string, secret: string | null | undefined = process.env.SEAT_SECRET): string {
  const ns = space.trim() || "onecocreation";
  const base = `${ns}-${slug}`;
  if (!secret || !secret.trim()) return base;
  const tag = createHmac("sha256", secret).update(`${LIVE_CALL_LABEL}:${ns}:${slug}`).digest("hex").slice(0, 16);
  return `${base}-${tag}`;
}
