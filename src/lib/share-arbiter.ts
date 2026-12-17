/**
 * ONE SCREEN SHARE AT A TIME (Heart Field phase 1, round 2; pac's decision
 * 3 of 2026-12-08: "only one person should be able to share their screen
 * at a time. If Love goes to share while someone else is sharing, it takes
 * the control since she is the admin").
 *
 * WHY IT LIVES HERE, IN OUR PAGES: the shipped Jitsi (docker stable-11146-2
 * = jitsi-meet 9365) has NO way for one participant to stop another's
 * screen share:
 *  · `executeCommand('muteEveryone', 'desktop')` → video-menu/actions.any.ts
 *    `muteRemote` returns early ("Unsupported media type") for anything but
 *    audio/video;
 *  · `toggle-moderation` covers audio and video only;
 *  · there is no "single sharer" config key.
 * What 9365 DOES give every embed: `contentSharingParticipantsChanged`
 * ({ data: ids sharing now }, base/tracks/subscriber.ts), `getRoomsInfo()`
 * (each participant's role), and `toggleShareScreen({ enable: false })`
 * for the page's OWN share. So each of our call pages stops its OWN share
 * when the rule says so. Nothing on the Jitsi server changes.
 *
 * THE RULE (pure, below):
 *  1. The host page (Love's operator session) never stops its own share.
 *  2. A member's share stops when a MODERATOR (Love, signed in as host in
 *     the call) is sharing too — whoever started first. So Love takes over,
 *     and a member who starts while Love shares is stopped at once.
 *  3. Member vs member: the NEWEST share wins; the earlier one stops. That
 *     matches Jitsi's own habit (the newest share is the one put large)
 *     and needs no "you may not" dialog. Arrival order is the order each
 *     page saw ids appear in the event, which is the same on every page.
 *
 * LIMITS: someone in the call from the raw meet link (not our page) runs no
 * code of ours and is not stopped; Love can still remove them from the
 * participants list. Two members starting in the same instant may both
 * stop (each sees the other as newer); either can simply share again.
 */

/** The new arrival order: ids still sharing keep their place, new ones join
 *  the end (the same idea as Jitsi's own video-layout subscriber). */
export function nextShareOrder(prev: readonly string[], now: readonly string[]): string[] {
  const kept = prev.filter((id) => now.includes(id));
  for (const id of now) if (!kept.includes(id)) kept.push(id);
  return kept;
}

export type ShareStopReason = "host" | "newer";

export function shouldStopMyShare(opts: {
  selfId: string | null;
  /** ids sharing now, oldest first (nextShareOrder) */
  order: readonly string[];
  /** participant ids with the moderator role (getRoomsInfo) */
  moderatorIds: readonly string[];
  /** this page is the host view (an operator session) */
  selfIsHost: boolean;
}): ShareStopReason | null {
  const { selfId, order, moderatorIds, selfIsHost } = opts;
  if (!selfId || selfIsHost || !order.includes(selfId)) return null;
  const others = order.filter((id) => id !== selfId);
  if (others.some((id) => moderatorIds.includes(id))) return "host";
  if (order.indexOf(selfId) < order.length - 1) return "newer";
  return null;
}

/** The words our page shows under the call (never laid over it). */
export function shareStopNote(reason: ShareStopReason): string {
  return reason === "host"
    ? "Love is sharing her screen now, so yours stopped. One screen at a time."
    : "Someone else started sharing, so yours stopped. One screen at a time.";
}

/** The moderator ids out of 9365's `getRoomsInfo()` answer (main room). */
export function moderatorIdsFromRoomsInfo(info: unknown): string[] {
  const rooms = (info as { rooms?: unknown })?.rooms;
  if (!Array.isArray(rooms)) return [];
  const main = rooms.find((r) => (r as { isMainRoom?: unknown })?.isMainRoom) ?? rooms[0];
  const ps = (main as { participants?: unknown })?.participants;
  if (!Array.isArray(ps)) return [];
  return ps
    .filter((p) => (p as { role?: unknown })?.role === "moderator")
    .map((p) => String((p as { id?: unknown }).id ?? ""))
    .filter(Boolean);
}
