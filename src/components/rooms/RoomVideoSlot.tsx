"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import JitsiRoom from "@/components/booking/JitsiRoom";
import LiveRoomBridge from "@/components/live/LiveRoomBridge";
import { useLiveRooms, sameLiveRoom, type LiveRoomIdentity } from "@/components/live/LiveRoomContext";
import CallLeftNote from "./CallLeftNote";
import { PixelAvatar } from "@frens-earth/arcade-ui";
import useNostrProfile from "@/hooks/useNostrProfile";
import { SPACE_NAME } from "@/lib/identity-config";
import { ROOMS } from "@/lib/matrix-rooms";
import { studioViewLink } from "@/lib/live-links";
import {
  signInDoorLine,
  signInDoorHref,
  packageDoorLine,
  type RoomGate,
} from "@/lib/room-access";
import { soulsOnline, handleOf, type RosterResult, type Soul } from "./RoomPresence";
import SceneFrame from "./SceneFrame";
import NextEventCard, { type StageEvent } from "./NextEventCard";
import CallToolbarToggle, { useToolbarPref } from "./CallToolbarToggle";
import { shareStopNote } from "@/lib/share-arbiter";
import type { StudioSceneId } from "@/lib/studio/scenes";

/**
 * THE VIDEO SLOT (TASK-123, 0018.06.16 a₿ — first embed TASK-146, 0018.06.17
 * a₿). The video region all four restored classroom layouts share. A stage
 * frame that holds the room's title in the dark and, when this room is
 * actually live, raises the gold door AND — the first slice of the Stage
 * Room mockup (canvas bc0bbb78) — mounts the same on-site Jitsi embed
 * /meet/[bookingId] proves, right here in the slot. Rose accents ride the
 * --rose token name only (T-121 owns the values).
 *
 * `jitsiDomain` and `liveRoom` are OPTIONAL and come from the server page
 * (the room page reads the site switches + derives the room name via
 * live.ts's ONE liveRoomName() helper — this client leaf never imports
 * live.ts itself, see that file's docblock). When either is absent the slot
 * degrades gracefully to the original text-only door: no domain/room means
 * no embed, only the honest fallback link.
 *
 * TASK-174 (0018.06.17 a₿ · block 966094) — the doors match:
 *  · the "Join Live Session" door leads to the room's OWN Stage
 *    (/rooms/<slug>, slug derived from the rooms registry by title —
 *    derive-or-dash: no match → /live, which embeds any live room since
 *    this lane), never to a page that cannot show it.
 *  · `door` is the SAME gate the chat follows (src/lib/room-access.ts's
 *    ONE roomGate decision + its shared door words), computed server-side
 *    by the room page and threaded down. Signed-out → the sign-in door
 *    with the room's name; a lower tier → "opens with the <package>" in
 *    words. (TASK-184: the Video/Materials/People vantages this once
 *    noted as unthreaded retired — the Stage, the only vantage mounting
 *    this slot, always threads the door.)
 *
 * TASK-245 (0018.06.23 a₿, the Admiral's ruling — "it's meant to be focused
 * on her and her reading. the others can be in a gallery area below."): a
 * SECOND rail. When `config.meeting.rail === "vdo"` and the room is live,
 * this slot shows Love's own studio (VDO.Ninja, Love's fork at
 * `vdoHost`) full-width instead of Jitsi — `?view=host&room=<studioRoom>`,
 * the same "one publisher" view link T-243's studioVdoLinks hands the
 * director's desk, `push=host` on her own push link so this view can
 * always find her. BELOW it, the Admiral's own follow-up ruling (civil
 * 2026-09-14): "for the gallery for the people watching: if they don't
 * want to be on video their profile picture should be displayed" — one
 * tile per soul the room's OWN presence already counts (RoomPresence's
 * soulsOnline, the exact "who's here" filter, never a second read — minus
 * the director herself, `stageMxids`: she IS the frame above, never a
 * watcher), a VDO view tile (`?view=<their handle>&room=<studioRoom>`) when
 * they're on camera — addressable ONLY once that guest published with
 * `&push=<their handle>`, else their member picture (the site's ONE picture
 * helper — useNostrProfile, same hook DoorButton/MemberProfile
 * already share — PixelAvatar's seeded body standing in for an absent one,
 * never a broken image). The gallery hides entirely when the room is
 * otherwise empty (only Love — the stage, never a "watcher" — is here).
 *
 * TASK-249: the named guest's own push door. T-243's
 * `.guest` link stayed bare (VDO assigns a random id), so a named guest's
 * OWN tile above could never find them — `cameraDoor` (the room page's
 * derivation, `live.ts`'s new `studioGuestCameraLink`) is that door: a
 * `push=<their handle>` link, rendered under the gallery ONLY for the
 * viewer Love actually named and only while they're present on camera.
 * Never gold — `btn-ghost`, a quiet door, not the money/join one.
 *
 * SEAM, stated plainly: nothing in this codebase reads the studio's actual
 * WebRTC state — the studio kit's live camera-live state is explicitly
 * Phase 2 (StudioRoom.tsx's own docblock, T-191), and no signal like it
 * exists anywhere else either (matrix presence only knows chat-online,
 * never "joined the VDO room"). Rather than fabricate one, the room page
 * derives `onCameraMxids` from the ONE real, already-typed intention Love
 * leaves lying around for this: the director's OWN guest roster
 * (studio/doc.ts's StudioDoc — her name and today's guests' names,
 * typed at /a/studio before the show) — a present soul whose display name
 * matches the host or a listed guest is who Love actually arranged to be
 * on camera today. A soul that matches nobody draws their picture — the
 * Admiral's own privacy default holds for everyone she didn't name.
 *
 * THE CALL STAYS WITH YOU (block 979,634, lane oc-call-pip; pac: "the
 * meeting is meant to keep the user in it ... in a picture-in-picture kind
 * of focus"). Inside the site (the layout's LiveRoomsProvider) the live
 * call is no longer mounted HERE: this seat renders LiveRoomBridge, and
 * the layout-owned LiveRoomDock holds the ONE JitsiRoom with the same
 * props, sitting exactly on this seat while it shows and in the corner
 * when the member scrolls past or walks to another page (client
 * navigation unmounts this page, never the layout, so the call never
 * drops). Outside the provider (the repo's renderToStaticMarkup tests,
 * any embed with no layout) the in-page JitsiRoom below is unchanged.
 * The room going dark (Love's End, the poll) forgets the call; a hang-up
 * while this page is open leaves CallLeftNote in the seat (the seat never
 * rejoins by itself).
 *
 * The Jitsi branch below stays byte-identical for `rail !== "vdo"` (absent
 * reads as jitsi, the pre-T-245 behavior) — this is a NEW branch inserted
 * ahead of it, never a rewrite of it.
 *
 * TASK-251 (0018.06.23 a₿) — Love's full-frame scenes (starting soon / be
 * right back / thank you) now honour `fullScene`: when the room page's own
 * derivation off the studio doc's `activeScene` resolves to a `full` kind
 * (`studioSceneKind`), the vdo rail's frame renders the site's own
 * `FullScene` inline (`SceneFrame.tsx`, a small client leaf that scales the
 * scene's fixed 1920×1080 canvas to fit) instead of the `?view=host`
 * iframe — this is the fix for "live 20 minutes early, camera off": before
 * this the viewer's frame just showed an empty host picture, because
 * nothing on the stage ever watched the scene id Love picks on her desk
 * (that id only ever rode a VDO `&website=` push, `/studio/overlay`'s own
 * gated route). `fullScene` null (the default, no full scene active) keeps
 * today's `?view=host` iframe exactly as it was. The gallery, the camera
 * door and the "Join Live Session" pill below the frame are UNCHANGED —
 * this only swaps what fills the frame above them.
 *
 * TASK-260 (0018.06.24 a₿, from the Admiral's walk of the Heart Field
 * stage) — three honesty fixes:
 *  · the title (`<h3 className="cl-video-title">`) said the literal word
 *    "Video" no matter what was on stage. It now reads the show's own name
 *    (`fullSceneShowTitle || roomTitle`, the exact derive-or-dash pattern
 *    `SceneFrame.tsx:94` already carries) — never blank, never "Video".
 *  · the "● Join Live Session" pill always led to `joinHref`, which —
 *    since this slot mounts ONLY on a room's OWN Stage — is always the
 *    page already open. `selfLink` (below) names that: whenever the
 *    component's own title resolves against the ROOMS registry (the only
 *    way this component is ever actually called), the pill is a door back
 *    to itself and is not rendered. The named guest's camera door (T-249's
 *    "Step on camera") and the sign-in/package doors are untouched — this
 *    only retires the self-referential gold pill.
 *  · the vdo rail's iframes (the host frame here, and each `GalleryTile`
 *    on-camera frame) now carry `&chat=0`, the fork's chat-suppress flag
 *    (`chatbutton`/`chat`/`cb` aliases, `~/dev/apps/onecocreation-studio/
 *    main.js:2393`, read-only reference clone) — the site's own Matrix
 *    chat rides beside the stage; the VDO frame never grows a second one.
 *
 * TASK-305 (0018.06.25 a₿) — both view tiles (the host frame here and
 * `GalleryTile`'s on-camera frame) now mint through `studioViewLink`
 * (`@/lib/live-links`, a NEW pure builder pulling the previously
 * hand-spelled `?view=<handle>&room=<r>&cleanoutput&autostart&chat=0`
 * shape into one source) and carry `roomKey`, threaded down from the room
 * page through `ClassroomView`/`StageView` (a Seam — flagged in
 * work-claims/task-305.md). Room+password is a DISTINCT VDO room (fork
 * `lib.js:27981-27989`), so once the room carries a key an unkeyed view
 * link would watch nothing at all. Absent `roomKey` (no `SEAT_SECRET`) —
 * every tile mints unkeyed, byte-identical to today.
 */
/** TASK-245: handle → npub, the one lookup this lane needs that no route
 *  yet exposes on its own — reused rather than reinvented from the public
 *  claim-availability answer (frens/availability already hands back an
 *  npub for a handle "already claimed", the same publicly-known fact
 *  nostr.json serves). A handle that isn't a claimed tag (an email member,
 *  or the lookup simply hasn't answered yet) stays null — no picture, no
 *  guess, the house initial tile stands. */
/** The live line, said once: two lines at every width, no dash (TASK-548). */
function LiveLine({ roomTitle, stageWord }: { roomTitle: string; stageWord: string }) {
  return (
    <>
      Love is live in {roomTitle} now.
      <br />
      {stageWord} is lit.
    </>
  );
}

function useHandleNpub(handle: string): string | null {
  const [npub, setNpub] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    fetch(`/api/member/availability?handle=${encodeURIComponent(handle)}&space=${encodeURIComponent(SPACE_NAME)}`, {
      cache: "no-store",
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (alive && typeof d?.npub === "string") setNpub(d.npub);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [handle]);
  return npub;
}

/** TASK-245: one gallery tile — the VDO view when this soul is on camera,
 *  else their own member picture, else the house initial tile. Never a
 *  broken image (PixelAvatar's seeded body always renders). */
function GalleryTile({
  soul,
  onCamera,
  vdoHost,
  studioRoom,
  roomKey,
}: {
  soul: Soul;
  onCamera: boolean;
  vdoHost: string;
  studioRoom: string;
  roomKey?: string;
}) {
  const handle = handleOf(soul.mxid);
  const npub = useHandleNpub(handle);
  const { profile } = useNostrProfile(npub);

  return (
    <div className="cl-gallery-tile">
      {onCamera ? (
        <iframe
          className="cl-gallery-tile__frame"
          /* TASK-260: &chat=0 — the fork's chat-off flag (main.js:2393,
             `chatbutton`/`chat`/`cb` aliases, "0"/"false"/"no"/"off" all
             hide the button); the site's own Matrix chat rides beside the
             stage, so the VDO frame never grows a second one. TASK-305:
             studioViewLink (live-links.ts) mints this now, appending
             `&password=<roomKey>` when the room is keyed — a view link
             needs the RAW password, never `&hash` (see that builder's
             docblock for the fork citations). */
          src={studioViewLink(vdoHost, studioRoom, handle, roomKey)}
          allow="autoplay; fullscreen"
          title={soul.name}
        />
      ) : profile?.picture ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={profile.picture} alt="" className="cl-gallery-tile__pic" />
      ) : (
        <PixelAvatar variant="player" seed={handle} size={48} />
      )}
      <p className="cl-gallery-tile__name">{soul.name}</p>
    </div>
  );
}

export default function RoomVideoSlot({
  live,
  roomTitle,
  jitsiDomain,
  liveRoom,
  displayName,
  door,
  doorPackage,
  rail,
  vdoHost,
  studioRoom,
  roomKey,
  roster,
  onCameraMxids,
  stageMxids,
  cameraDoor,
  fullScene,
  fullSceneShowTitle,
  fullSceneStartsAt,
  fullSceneAfterHoursLine,
  stageWord = "The stage",
  callView,
  allowShare,
  nextEvent,
}: {
  live: boolean;
  roomTitle: string;
  jitsiDomain?: string;
  liveRoom?: string;
  displayName?: string;
  /** TASK-174: the room page's gate decision for THIS visitor — absent
   *  reads as "open" (the pre-gate behavior, byte-identical). */
  door?: RoomGate;
  /** the package the door opens with (TIERS' own name, threaded server-side) */
  doorPackage?: string | null;
  /** TASK-245: the site's meeting rail — absent/"jitsi" reads as the
   *  pre-T-245 Jitsi behavior, byte-identical. */
  rail?: "jitsi" | "vdo" | "static";
  /** TASK-245: config.meeting.vdoHost — Love's own studio fork, never the
   *  public vdo.ninja (T-243's law). */
  vdoHost?: string;
  /** TASK-245: the studio's own room name (T-243's studioVdoLinks, one
   *  more word than liveRoom — the studio is its own room, not this
   *  room's namespaced alias). */
  studioRoom?: string;
  /** TASK-305: the room's derived password (live.ts's studioRoomKey),
   *  threaded through so the view tiles below (host frame + gallery)
   *  carry `&password=<key>` — a keyed room is a DIFFERENT VDO room, so
   *  an unkeyed view link would watch nothing. Absent = SEAT_SECRET isn't
   *  set (derive-or-dash) and every view tile mints unkeyed, exactly like
   *  today. */
  roomKey?: string;
  /** TASK-245: the room page's ONE roster/presence read (T-184's 429 hunt)
   *  — the gallery's source of WHO, the exact same read RoomPresence
   *  already renders from, never a second one. */
  roster?: RosterResult | null;
  /** TASK-245: present souls Love actually arranged to be on camera today
   *  — the room page's own derivation off the director's guest roster
   *  (studio/doc.ts's StudioDoc: her name + today's guests), never a
   *  guessed or fabricated live signal. Absent/empty (no studio doc, or
   *  nobody present matches a named soul) reads as "everyone draws their
   *  picture" — the Admiral's own privacy default. */
  onCameraMxids?: readonly string[];
  /** TASK-245: present souls who ARE the stage (the director, matched by
   *  name against the studio doc on the room page) — already the big frame
   *  above the gallery, so never a tile in it. Absent = nobody excluded. */
  stageMxids?: readonly string[];
  /** TASK-249: THIS viewer's own camera door — set by the room page only
   *  when Love named them as today's guest and they're present on camera
   *  (`onCameraMxids` above holds who; this is the one door addressed to
   *  the viewer themself). Absent/null = nothing rendered, not even the
   *  wrapping paragraph — grep-pin: "Step on camera" appears zero times
   *  when this prop is absent. */
  cameraDoor?: string | null;
  /** TASK-251: the room page's own derivation off the studio doc's
   *  `activeScene` — set only when its kind is `full` (the overlay route's
   *  one branch point, `studioSceneKind`, read once server-side). Null/
   *  absent = no full scene active, the pre-T-251 `?view=host` iframe.
   *  First paint only; `ClassroomView`'s `/api/live` poll carries updates
   *  while a viewer watches (the doc can change mid-show). */
  fullScene?: Extract<StudioSceneId, "starting" | "brb" | "ending"> | null;
  /** TASK-251: the studio doc's own show title (derive-or-dash applied in
   *  `SceneFrame`), SSR'd once alongside `fullScene` — never re-polled. */
  fullSceneShowTitle?: string;
  /** TASK-251: the "starting soon" scene's countdown target, ISO — "" = no clock. */
  fullSceneStartsAt?: string;
  /** TASK-251: the "thank you" scene's after-hours line — "" = omitted. */
  fullSceneAfterHoursLine?: string;
  /** Love's marks (block 979,231): what the stage is called in the two
   *  visitor lines below. StageView passes "The Playground" on the Heart
   *  Field and the Playground rooms (reading-room.ts's
   *  stageIsThePlayground); every other room keeps "The stage". */
  stageWord?: string;
  /** Heart Field phase 1 (items 1, 3, 4): which view of the call this
   *  viewer gets — "member" (muted, camera chosen at prejoin, the safe
   *  toolbar) or "host" (Love: full toolbar, straight in). Absent = the
   *  pre-phase-1 embed, byte-identical (tests/stage-shows-the-studio). */
  callView?: "member" | "host";
  /** member view: may members share their screen in this room now */
  allowShare?: boolean;
  /** Heart Field phase 1 (item 7): what's next on this stage when it's
   *  dark. Absent/null = the room's honest "dark until live" line. */
  nextEvent?: StageEvent | null;
}) {
  /* Heart Field phase 1 (item 3): the per-person toolbar show/hide */
  const [toolbarShown, setToolbarShown] = useToolbarPref();
  /* round 2: one screen share at a time — our words when this member's
     own share stopped because Love or a newer sharer took over */
  const [shareNote, setShareNote] = useState<string | null>(null);
  const canEmbed = live && !!jitsiDomain && !!liveRoom;
  /* the call stays with you (lane oc-call-pip): inside the layout's
     provider the call rides the dock; `callLeft` = they hung up here */
  const liveStore = useLiveRooms();
  const pathname = usePathname();
  const [callLeft, setCallLeft] = useState(false);
  const mounted = useRef(false);
  const liveStoreRef = useRef(liveStore);
  useEffect(() => {
    liveStoreRef.current = liveStore;
  });
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  /* the room's own slug, derived from the registry by title (the title
     itself comes from the same registry at the page) */
  const own = ROOMS.find((r) => r.title === roomTitle);
  const slug = own ? own.id.slice(1, own.id.indexOf(":")) : null;
  const joinHref = slug ? `/rooms/${slug}` : "/live";
  /* TASK-260: the pill stops lying. RoomVideoSlot mounts ONLY on the room's
     OWN Stage (StageView, only ever reached from /rooms/[slug]/page.tsx
     with THIS room's own title) — so whenever `own` resolves, `joinHref`
     is provably the page already rendering right now. A "Join Live
     Session" door to the page you're already reading never goes anywhere;
     it used to just sit there looking like a door. `slug` null (roomTitle
     doesn't match a registered room — no caller does this today, but the
     text-only fallback stays honest if one ever does) is the one case
     `joinHref` might be a REAL door (`/live`), so the pill still renders
     then. */
  const selfLink = slug !== null;
  const gate: RoomGate = door ?? "open";
  /* TASK-245: the vdo rail's own embed gate — live + both halves of the
     studio address present. Checked AHEAD of `canEmbed` so a config that
     (misconfigured) carries both a jitsiDomain and rail:"vdo" still shows
     the studio, never Jitsi silently, when the operator chose vdo. */
  const canEmbedVdo = rail === "vdo" && live && !!vdoHost && !!studioRoom;
  const stageSet = new Set(stageMxids ?? []);
  const souls: Soul[] = roster?.ok
    ? soulsOnline(roster.joined, roster.presence).filter((s) => !stageSet.has(s.mxid))
    : [];
  const onCameraSet = new Set(onCameraMxids ?? []);

  /* the room call this seat would hold right now (the dock's identity) */
  const docked = !!liveStore && canEmbed && !canEmbedVdo && gate !== "signin" && gate !== "package";
  const callKey = docked ? `${jitsiDomain}|${liveRoom}` : null;
  const lastCall = useRef<LiveRoomIdentity | null>(null);
  useEffect(() => {
    const now: LiveRoomIdentity | null = callKey ? { kind: "call", domain: jitsiDomain!, room: liveRoom! } : null;
    const was = lastCall.current;
    lastCall.current = now;
    /* the room went dark (Love's End, the poll) or changed under the call:
       forget the old call outright, there is nothing to rejoin. An unmount
       never runs this (navigation keeps the call). */
    if (was && !sameLiveRoom(was, now)) {
      liveStoreRef.current?.dismissIf(was);
      setCallLeft(false);
    }
  }, [callKey, jitsiDomain, liveRoom]);
  /* the call's own farewell (their hang-up, or Love ending it in Jitsi)
     while THIS page is open: the seat says so and waits for their tap. A
     stale call after this page unmounted does nothing (the dock's rejoin
     card is the way back then). Stable: the bridge hands it to the store. */
  const callEnded = useCallback(() => {
    if (!mounted.current) return;
    setCallLeft(true);
    liveStoreRef.current?.dismissIf(lastCall.current);
  }, []);
  const callShareStopped = useCallback((r: Parameters<typeof shareStopNote>[0]) => {
    if (mounted.current) setShareNote(shareStopNote(r));
  }, []);

  return (
    <div className="card cl-video-slot">
      {/* TASK-260: the stage says the show's name, never the placeholder
          "Video" — derive-or-dash, the same fallback SceneFrame.tsx:94
          already performs (`showTitle || cartridge.copy.productName`):
          the studio doc's own show title when threaded (fullSceneShowTitle,
          set only while a full-frame interstitial is active — starting
          soon/brb/ending, `src/app/rooms/[slug]/page.tsx`'s own gate),
          else the room's own registered title, never blank. */}
      <h3 className="cl-video-title">{fullSceneShowTitle || roomTitle}</h3>
      {live && gate === "signin" ? (
        /* the sign-in door — the SAME words the chat's door says */
        <div className="cl-video-stage">
          <div>
            <p style={{ margin: "0 0 12px", color: "var(--ink-body)", fontSize: ".9rem", maxWidth: 380 }}>
              {signInDoorLine(roomTitle)}
            </p>
            <Link href={signInDoorHref(slug)} className="btn btn-sm">
              Sign in · join free
            </Link>
          </div>
        </div>
      ) : live && gate === "package" ? (
        /* the lower-tier door — "opens with the <package>" in words */
        <div className="cl-video-stage">
          <div>
            <p style={{ margin: "0 0 6px", color: "var(--ink-body)", fontSize: ".9rem", maxWidth: 380 }}>
              🔒 {packageDoorLine(doorPackage ?? null)}
            </p>
            <p style={{ margin: "0 0 12px", color: "var(--muted)", fontSize: ".86rem", maxWidth: 380 }}>
              The lock is an invitation — everything inside stays waiting for you.
            </p>
            <Link href="/memberships" className="btn btn-sm">
              See the memberships
            </Link>
          </div>
        </div>
      ) : canEmbedVdo ? (
        <div>
          <div className="cl-stage-embed">
            {fullScene ? (
              /* TASK-251: Love's full-frame scene, INLINE — no camera, no
                 overlay token, just the same picture /studio/overlay shows */
              <SceneFrame
                scene={fullScene}
                showTitle={fullSceneShowTitle ?? ""}
                startsAt={fullSceneStartsAt ?? ""}
                afterHoursLine={fullSceneAfterHoursLine ?? ""}
              />
            ) : (
              <iframe
                style={{ width: "100%", height: "100%", border: 0 }}
                /* TASK-260: &chat=0 — see GalleryTile's own note above; the
                   host frame gets the same chat-off flag the tiles do.
                   TASK-305: studioViewLink mints this now — see
                   GalleryTile's note on why the raw password (not &hash). */
                src={studioViewLink(vdoHost!, studioRoom!, "host", roomKey)}
                allow="autoplay; camera; microphone; fullscreen"
                title={`${roomTitle} — the studio`}
              />
            )}
          </div>
          {souls.length > 0 && (
            <div className="cl-stage-gallery" aria-label="Who's watching">
              {souls.map((s) => (
                <GalleryTile
                  key={s.mxid}
                  soul={s}
                  onCamera={onCameraSet.has(s.mxid)}
                  vdoHost={vdoHost!}
                  studioRoom={studioRoom!}
                  roomKey={roomKey}
                />
              ))}
            </div>
          )}
          {cameraDoor && (
            <div style={{ margin: "0 0 12px" }}>
              <p style={{ margin: "0 0 6px", color: "var(--muted)", fontSize: ".86rem", maxWidth: 380 }}>
                Love named you as today&apos;s guest — this opens your studio camera in a new tab; your tile here
                follows.
              </p>
              <a href={cameraDoor} target="_blank" rel="noopener noreferrer" className="btn btn-ghost">
                Step on camera
              </a>
            </div>
          )}
          <p style={{ margin: "0 0 12px", color: "var(--ink-body)", fontSize: ".9rem" }}>
            <LiveLine roomTitle={roomTitle} stageWord={stageWord} />
          </p>
          {/* TASK-260: the pill stops lying — never a door back to the page
              you're already on. See `selfLink`'s note above. */}
          {!selfLink && (
            <Link href={joinHref} className="btn btn-gold" style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
              ● Join Live Session
            </Link>
          )}
        </div>
      ) : canEmbed ? (
        <div>
          <div className={`cl-stage-embed kit-call-tall${callView ? " cl-call-frame" : ""}${docked ? " cl-call-seat" : ""}`}>
            {docked && callLeft ? (
              <CallLeftNote roomTitle={roomTitle} onJoinAgain={() => setCallLeft(false)} />
            ) : docked ? (
              <LiveRoomBridge
                kind="call"
                domain={jitsiDomain!}
                room={liveRoom!}
                title={roomTitle}
                homePath={pathname || joinHref}
                homeLabel={`Back to ${roomTitle}`}
                callView={callView}
                allowShare={allowShare}
                displayName={displayName}
                liveSlug={slug ?? undefined}
                onEnded={callEnded}
                onShareStopped={callView === "member" ? callShareStopped : undefined}
              />
            ) : (
            <JitsiRoom
              domain={jitsiDomain!}
              room={liveRoom!}
              displayName={displayName}
              height="100%"
              callView={callView}
              allowShare={allowShare}
              toolbarAlwaysVisible={callView ? toolbarShown : undefined}
              onShareStopped={callView === "member" ? (r) => setShareNote(shareStopNote(r)) : undefined}
            />
            )}
          </div>
          {callView && <CallToolbarToggle shown={toolbarShown} onChange={setToolbarShown} />}
          {shareNote && <p className="cl-share-note" role="status">{shareNote}</p>}
          <p style={{ margin: "0 0 12px", color: "var(--ink-body)", fontSize: ".9rem" }}>
            <LiveLine roomTitle={roomTitle} stageWord={stageWord} />
          </p>
          {!selfLink && (
            <Link href={joinHref} className="btn btn-gold" style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
              ● Join Live Session
            </Link>
          )}
        </div>
      ) : (
        <div className="cl-video-stage">
          {live ? (
            <div>
              <p style={{ margin: "0 0 12px", color: "var(--ink-body)", fontSize: ".9rem" }}>
                <LiveLine roomTitle={roomTitle} stageWord={stageWord} />
              </p>
              {!selfLink && (
                <Link href={joinHref} className="btn btn-gold" style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                  ● Join Live Session
                </Link>
              )}
            </div>
          ) : nextEvent !== undefined ? (
            /* Heart Field phase 1 (item 7): the next-event card — the
               room page always threads `nextEvent` (null = nothing on the
               calendar, the card keeps the honest dark line) */
            <NextEventCard event={nextEvent} stageWord={stageWord} />
          ) : (
            <p style={{ margin: 0, color: "var(--muted)", fontSize: ".86rem", maxWidth: 340 }}>
              {stageWord} is dark until this room goes live — the door lights right here when it does.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
