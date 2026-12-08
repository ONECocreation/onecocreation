import type { Metadata } from "next";
import Link from "next/link";
import type { Data } from "@puckeditor/core";
import { Render } from "@puckeditor/core";
import "@puckeditor/core/no-external.css";
import SiteHeader from "@/components/SiteHeader";
import SiteFooter from "@/components/SiteFooter";
import PaletteVars from "@/components/PaletteVars";
import PopupHost from "@/components/PopupHost";
import { config } from "@/lib/puck-config";
import { getPuckPage } from "@/lib/puck-store";
import { TIERS } from "@/lib/entitlement";
import { headers } from "next/headers";
import { getLiveState, roomForSlug, LIVE_SCHEDULE, LIVE_YOUTUBE } from "@/lib/live";
import { liveCallRoomName } from "@/lib/live-call-name";
import { memberRoomName } from "@/lib/member-call-name";
import { sessionsFromCookieHeader } from "@/lib/member-auth";
import { operatorFromCookieHeader } from "@/lib/operator-auth";
import { tierForSubject } from "@/lib/member-tier";
import { roomGate } from "@/lib/room-access";
import { SPACE_NAME } from "@/lib/identity-config";
import { memberShareFor } from "@/lib/site-config-rooms";
import { getSiteConfig } from "@/lib/site-config";
import { classesDoor } from "@/lib/classes";
import RoomCall from "@/components/rooms/RoomCall";
import { applyLiveToPuck, type LiveDoorLiveProps } from "@/lib/puck-blocks/live-door";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Live — One Cocreation",
};

/** The visitor's cookie header — null outside a request (a static render,
 *  the tests' direct page call): read as signed out, never a throw. */
async function requestCookieHeader(): Promise<string | null> {
  try {
    return (await headers()).get("cookie");
  } catch {
    return null;
  }
}

/**
 * THE LIVE PAGE (TASK-37/S40 lane 2, H13 ruled). Live: what's on, who can
 * enter (tier honesty straight from the room's own gate), the door in —
 * which is the member door, so sign-in and locks stay exactly as honest as
 * the rooms shelf. Idle: the schedule voice (the single truth the /a
 * console now reads too) + the standing YouTube pointer. TASK-146
 * (0018.06.17 a₿): when live, the same on-site Jitsi embed the classroom
 * Video vantage mounts appears above the door card here too. TASK-174
 * (0018.06.17 a₿ · block 966094): the embed follows WHICHEVER room is live
 * — class or community (a live Commons showed no embed here before, and
 * the door below led nowhere that could show it).
 */
export default async function LivePage() {
  /* the server work stays FIRST (the route-gate-first idiom): the live
     flag is judged here on the server for BOTH branches — the fallback
     reads it below, the designer branch gets it injected into the LiveDoor
     block at render time (never stored) */
  const state = await getLiveState();
  const room = state.live && state.room ? roomForSlug(state.room) : undefined;
  /* TASK-146: the live door's video embed — same domain/room derivation
   * as the classroom Video vantage, the ONE liveRoomName() helper, never a
   * second invention. TASK-174: any kind embeds — the doors match. */
  /* Heart Field phase 1 (item 8): /live used to mount the live room's call
     for ANYONE, signed in or not, with the full toolbar. Now the embed
     follows the room's own gate exactly like the room page: a signed-in
     visitor the room admits (or an operator) gets the call — the secret
     name (live-call-name.ts), the member view (muted, camera chosen at
     prejoin, the safe toolbar) and their chosen name, never an email.
     Everyone else gets the card below and its "Enter the room" door, which
     the rooms middleware turns into sign-in. */
  const cookieHeader = await requestCookieHeader();
  const session = sessionsFromCookieHeader(cookieHeader)[0] ?? null;
  const isHost = !!operatorFromCookieHeader(cookieHeader);
  const switchesForEmbed = await getSiteConfig();
  let embed: { jitsiDomain: string; liveRoom: string; displayName?: string; callView: "member" | "host"; allowShare: boolean } | null = null;
  if (state.live && room && (session || isHost)) {
    const tier = session ? await tierForSubject(`${session.handle}@${session.space}`) : null;
    const gate = isHost ? "open" : roomGate(room.minTier, { signedIn: !!session, tier });
    if (gate === "open") {
      embed = {
        jitsiDomain: switchesForEmbed.meeting.jitsiDomain,
        liveRoom: liveCallRoomName(SPACE_NAME, state.room!),
        displayName: session ? await memberRoomName(session) : "Host",
        callView: isHost ? "host" : "member",
        allowShare: memberShareFor(switchesForEmbed.rooms, state.room!),
      };
    }
  }

  /* TASK-296 wave B, pair live — PUCK first, mirroring /about
     (page.tsx:68-88): once Love publishes the Puck rebuild (/style/live ->
     Publish), the live /live serves it. Until then, the hand-built page
     below is untouched — nothing changes for visitors until she chooses
     it. The flag is never frozen either way: the designer branch resolves
     it fresh on every request and applyLiveToPuck puts it into the block
     and NOWHERE else. The <main> wears mgmt-ground/mgmt-body (the bb-time
     lesson): the block embeds app chrome (.card/.btn/.note/mgmt-title)
     whose classes assume the mgmt remapping. */
  /* block 976,021: the idle "Classes & Community" sentence follows the
     Classes switch on both branches (classesDoor; null hides it). */
  const classesHref = classesDoor(await getSiteConfig());
  const puck = await getPuckPage("live");
  if (puck) {
    const live: LiveDoorLiveProps | null = room
      ? {
          slug: state.room!,
          title: room.title,
          kind: room.kind === "community" ? "community" : "class",
          tierName: room.minTier === "all" ? null : TIERS[room.minTier].name,
          startedAt: state.startedAt,
        }
      : null;
    return (
      <>
        <SiteHeader />
        <PaletteVars />
        <main className="mgmt-ground mgmt-body">
          <Render config={config} data={applyLiveToPuck(puck as Data, { live, embed, classesHref })} />
        </main>
        <SiteFooter />
        {/* STUDIO P2: the popup host rides the designer branch (the fallback
            never had one — byte-identical law — so it is not added there) */}
        <PopupHost />
      </>
    );
  }

  return (
    <main className="mgmt-ground">
      <SiteHeader />
      <section className="mgmt-wrap mgmt-body" style={{ maxWidth: 880 }}>
        <header className="mgmt-head">
          <p className="mgmt-eyebrow">Live</p>
          <h1 className="mgmt-title">{state.live && room ? "Love is live now" : "Live, on the rhythm"}</h1>
        </header>

        {state.live && room ? (
          <>
            {embed && (
              <RoomCall
                domain={embed.jitsiDomain}
                room={embed.liveRoom}
                displayName={embed.displayName}
                callView={embed.callView}
                allowShare={embed.allowShare}
              />
            )}
            <div className="card" style={{ padding: "20px 22px" }}>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 10 }}>
                <span
                  style={{
                    borderRadius: 999,
                    padding: "3px 12px",
                    fontSize: ".64rem",
                    fontWeight: 700,
                    letterSpacing: ".08em",
                    textTransform: "uppercase",
                    background: "rgba(139,118,196,.16)",
                    color: "var(--info)",
                    border: "1px solid rgba(139,118,196,.45)",
                  }}
                >
                  ● live now
                </span>
                <span
                  style={{
                    borderRadius: 999,
                    padding: "3px 12px",
                    fontSize: ".64rem",
                    fontWeight: 700,
                    letterSpacing: ".08em",
                    textTransform: "uppercase",
                    ...(room.kind === "class"
                      ? { background: "rgba(139,118,196,.16)", color: "var(--info)", border: "1px solid rgba(139,118,196,.45)" }
                      : { background: "rgba(197,110,139,.13)", color: "var(--err)", border: "1px solid rgba(197,110,139,.4)" }),
                  }}
                >
                  {room.kind === "class" ? "Class" : "Community"}
                </span>
              </div>
              <h2 style={{ fontFamily: "var(--font-h3)", fontWeight: 400, fontSize: "1.3rem", margin: "0 0 6px" }}>
                {room.title}
              </h2>
              <p style={{ color: "var(--muted)", fontSize: ".88rem", margin: "0 0 16px" }}>
                {room.minTier === "all"
                  ? "Open to every signed-in member — the Community Circle is free."
                  : `Opens with the ${TIERS[room.minTier].name} package — and everything above it.`}
                {state.startedAt
                  ? ` The doors opened at ${new Date(state.startedAt * 1000).toUTCString().slice(17, 22)} UTC.`
                  : ""}
              </p>
              <Link className="btn" href={`/rooms/${state.room}`}>
                Enter the room
              </Link>
              <p className="note" style={{ marginTop: 16 }}>
                Signing in is the same door as ever — if the room is above your package it will say so kindly, and show you the way in.
              </p>
            </div>
          </>
        ) : (
          <div className="card" style={{ padding: "20px 22px" }}>
            <p style={{ margin: "0 0 10px" }}>
              📺 <b>{LIVE_SCHEDULE}</b> — Love goes live on{" "}
              <a href={LIVE_YOUTUBE} target="_blank" rel="noreferrer" style={{ color: "var(--gold-deep)" }}>
                YouTube
              </a>
              . The replay stays on the channel when the moment passes.
            </p>
            {classesHref && (
              <p style={{ margin: 0, color: "var(--muted)", fontSize: ".88rem" }}>
                Classes and community gather in the rooms —{" "}
                <Link href={classesHref} style={{ color: "var(--gold-deep)" }}>
                  Classes &amp; Community
                </Link>{" "}
                shows every door and what opens it. When a room opens live, this page carries it here.
              </p>
            )}
          </div>
        )}
      </section>
      <SiteFooter />
    </main>
  );
}
