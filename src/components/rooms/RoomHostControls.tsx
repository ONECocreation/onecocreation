"use client";

import { useState } from "react";

/**
 * LOVE HOSTS FROM INSIDE THE ROOM (Heart Field phase 1, item 1; pac's
 * ruling 1: "Signed in as operator she can start the meeting / go live
 * and see exactly what members see, plus her extra buttons").
 *
 * Rendered by StageView ONLY when the room page found an operator session
 * (server-side, operatorFromCookieHeader). Nothing new on the wire: the
 * buttons ride the SAME switch /a/studio's "Read live on the site" door
 * uses (POST /api/admin/live open/close — the live flag, the opening word
 * in the room's chat, the banner), and the share switch rides the SAME
 * per-room map as the chat switch (PUT /api/admin/site rooms.<slug>).
 * Both routes are operator-gated on their own; this card is only the
 * place she presses them.
 *
 * Go live → the flag goes up, and her own stage mounts the call in the
 * HOST view (full toolbar, straight in, no prejoin card): one click.
 * Members' stages pick it up on their next 20 s poll.
 *
 * "Members may share screen" is LIVE: members' calls receive the new
 * toolbar through Jitsi's overwriteConfig within one poll (~20 s), no
 * rejoin. A member already sharing is not cut off by switching it off —
 * Love stops them from the participants list, as today.
 */
export type HostAction = "open" | "close";

export function hostLiveBody(action: HostAction, slug: string): { action: HostAction; room?: string } {
  return action === "open" ? { action, room: slug } : { action };
}

export function memberSharePatch(slug: string, on: boolean): { rooms: Record<string, { memberShare: "on" | "off" }> } {
  return { rooms: { [slug]: { memberShare: on ? "on" : "off" } } };
}

export default function RoomHostControls({
  slug,
  roomTitle,
  live,
  liveElsewhere,
  memberShare,
  directCallUrl,
  onChanged,
}: {
  slug: string;
  roomTitle: string;
  /** this room is live now (the room page's poll) */
  live: boolean;
  /** another room holds the live flag (its title), else null */
  liveElsewhere: string | null;
  memberShare: boolean;
  /** the call's own address on the meet server, for a second tab — handed
   *  to operators only */
  directCallUrl: string | null;
  /** the parent's optimistic update after a successful press */
  onChanged: (next: { live?: boolean; memberShare?: boolean }) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  async function act(action: HostAction) {
    setBusy(true);
    setNote(null);
    try {
      const r = await fetch("/api/admin/live", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(hostLiveBody(action, slug)),
      });
      const d = await r.json().catch(() => null);
      if (d?.ok) {
        onChanged({ live: action === "open" });
        setNote(action === "open" ? "You're live. Members' stages light within about 20 seconds." : "The room rests. Thank you.");
      } else {
        setNote(d?.reason ?? `That didn't go through (${r.status}).`);
      }
    } catch {
      setNote("The switch couldn't be reached. Try again.");
    }
    setBusy(false);
  }

  async function share(on: boolean) {
    setBusy(true);
    setNote(null);
    try {
      const r = await fetch("/api/admin/site", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(memberSharePatch(slug, on)),
      });
      const d = await r.json().catch(() => null);
      if (d?.ok) {
        onChanged({ memberShare: on });
        setNote(on ? "Members can share their screen now." : "Screen sharing is yours alone again.");
      } else {
        setNote(d?.reason ?? `That didn't go through (${r.status}).`);
      }
    } catch {
      setNote("The switch couldn't be reached. Try again.");
    }
    setBusy(false);
  }

  return (
    <div className="cl-host" role="region" aria-label="Host controls">
      <p className="cl-host__eyebrow">Host · only you see this</p>
      <div className="cl-host__row">
        {live ? (
          <>
            <span className="cl-host__live">● Live in {roomTitle}</span>
            <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => void act("close")}>
              End
            </button>
          </>
        ) : (
          <button type="button" className="btn btn-gold btn-sm" disabled={busy} onClick={() => void act("open")}>
            Go live here
          </button>
        )}
        <label className="cl-host__switch">
          <input type="checkbox" checked={memberShare} disabled={busy} onChange={(e) => void share(e.target.checked)} />
          <span>Members may share screen</span>
        </label>
      </div>
      {!live && liveElsewhere && (
        <p className="cl-host__note">{liveElsewhere} is live right now. Going live here moves the live switch to this room.</p>
      )}
      {live && directCallUrl && (
        <>
          <p className="cl-host__note">
            Your call is on the stage below, with your full toolbar. Sign in as the host inside it when Jitsi asks.
          </p>
          {/* round 2 (pac's pin on pair 14): the link on a line of its own */}
          <p className="cl-host__tab">
            <a href={directCallUrl} target="_blank" rel="noopener noreferrer">Open it in its own tab</a>
          </p>
        </>
      )}
      {note && <p className="cl-host__note" role="status">{note}</p>}
    </div>
  );
}
