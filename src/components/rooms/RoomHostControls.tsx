"use client";

import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { APP_FALLBACK_MS, appDevice, appStoreUrl, appleDeviceNoun, jitsiAppLink, type AppDevice } from "@/lib/jitsi-app";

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

/** Block 980,0xx: on a CLASS page the open names the class too, so the
 *  live session and any recording made in it belong to that class. The
 *  room and the class page light from the SAME flag either way. */
export function hostLiveBody(action: HostAction, slug: string, classId?: string): { action: HostAction; room?: string; classId?: string } {
  if (action !== "open") return { action };
  return classId ? { action, room: slug, classId } : { action, room: slug };
}

/** block 979,629: which app link this browser needs ("apple": iPhone or
 *  iPad, an iPadOS iPad reporting itself as a Mac included; "android"), or
 *  null on a computer. Read on the client; the server render says null, so
 *  the page never hydrates differently. */
const noSubscribe = () => () => {};
function useAppDevice(): AppDevice | null {
  return useSyncExternalStore(
    noSubscribe,
    () => appDevice({ userAgent: navigator.userAgent, platform: navigator.platform, maxTouchPoints: navigator.maxTouchPoints }),
    () => null,
  );
}

function useAppleNoun(): "iPhone" | "iPad" {
  return useSyncExternalStore(noSubscribe, () => appleDeviceNoun(navigator.userAgent), () => "iPad");
}

/** The plain line on an iPad or phone: why the app, and what stays here. */
export function appShareNote(device: AppDevice, live: boolean, noun: "iPhone" | "iPad" = "iPad"): string {
  const why = device === "apple"
    ? `Screen sharing isn't possible in Safari on ${noun}. To share, open this room in the Jitsi Meet app.`
    : "Screen sharing isn't possible in a phone's browser. To share, open this room in the Jitsi Meet app.";
  return live
    ? `${why} Keep this page open and your call here joined: Go live, Record and End are pressed here.`
    : `${why} Go live first, and the app button appears here.`;
}

/** block 979,629: "Open in Jitsi Meet app", beside "Open it in its own tab".
 *  The https address always opens a browser tab (the app's universal links
 *  are Jitsi's own domains only), so this uses the app's own scheme
 *  (src/lib/jitsi-app.ts, with the Jitsi source it was checked against).
 *  If the page is still in front after APP_FALLBACK_MS, the app didn't take
 *  over (not installed), and the store link appears. Host only: it is built
 *  from the host-only call address and never shows that address as words. */
export function JitsiAppButton({ device, directCallUrl, initialFallback = false }: { device: AppDevice; directCallUrl: string; initialFallback?: boolean }) {
  const link = jitsiAppLink(directCallUrl, device);
  const [fallback, setFallback] = useState(initialFallback);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    const away = () => {
      if (document.visibilityState === "hidden" && timer.current) {
        clearTimeout(timer.current);
        timer.current = null;
      }
    };
    document.addEventListener("visibilitychange", away);
    window.addEventListener("pagehide", away);
    return () => {
      document.removeEventListener("visibilitychange", away);
      window.removeEventListener("pagehide", away);
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);
  if (!link) return null;
  const tried = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      timer.current = null;
      if (document.visibilityState === "visible") setFallback(true);
    }, APP_FALLBACK_MS);
  };
  return (
    <>
      <a className="btn btn-gold btn-sm cl-host__app" href={link} onClick={tried}>Open in Jitsi Meet app</a>
      {fallback && (
        <span className="cl-host__store" role="status">
          No app yet? <a href={appStoreUrl(device)} target="_blank" rel="noopener noreferrer">
            {device === "apple" ? "Get Jitsi Meet from the App Store" : "Get Jitsi Meet from Google Play"}
          </a>
        </span>
      )}
    </>
  );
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
  record,
  classTitle,
  classId,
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
  /** block 979,318: Love's Record / Stop (RoomRecording's RecordControl),
   *  present only while the recordings flag is on; shown while live. */
  record?: ReactNode;
  /** block 980,0xx: the card sits on a class page — Go live opens the room
   *  FOR this class (hostLiveBody) */
  classId?: string;
  classTitle?: string;
}) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const device = useAppDevice();
  const noun = useAppleNoun();

  async function act(action: HostAction) {
    setBusy(true);
    setNote(null);
    try {
      const r = await fetch("/api/admin/live", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(hostLiveBody(action, slug, classId)),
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
      {live && <p className="cl-host__live">● Live in {roomTitle}</p>}
      {classId && !live && classTitle && (
        <p className="cl-host__note">Going live here opens {roomTitle} for {classTitle}. A recording made now is saved with this class.</p>
      )}
      {/* round 2 (pac's marks on #216, 2026-12-08): the class buttons sit in
          ONE deliberate row — End and Record share it in two equal columns
          on every width, Record's one-line hint spans under both — instead
          of a free-wrapping row. Record/Stop (block 979,318) lives here,
          in Love's own card, so she can turn recording on and off during
          the class. */}
      <div className={`cl-host__actions${live && record ? " cl-host__actions--two" : ""}`}>
        {live ? (
          <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => void act("close")}>
            End
          </button>
        ) : (
          <button type="button" className="btn btn-gold btn-sm" disabled={busy} onClick={() => void act("open")}>
            Go live here
          </button>
        )}
        {live && record}
      </div>
      <label className="cl-host__switch">
        <input type="checkbox" checked={memberShare} disabled={busy} onChange={(e) => void share(e.target.checked)} />
        <span>Members may share screen</span>
      </label>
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
            {device && <JitsiAppButton device={device} directCallUrl={directCallUrl} />}
          </p>
        </>
      )}
      {device && directCallUrl && (
        <p className="cl-host__note cl-host__ipad" data-testid="host-app-note">{appShareNote(device, live, noun)}</p>
      )}
      {note && <p className="cl-host__note" role="status">{note}</p>}
    </div>
  );
}
