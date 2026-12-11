"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import VantageSwitcher from "./VantageSwitcher";
import { useRoomVantage } from "./vantage";
import { stageIsThePlayground } from "@/lib/reading-room";
import LessonPathView from "./LessonPathView";
import CircleView from "./CircleView";
import StageView from "./StageView";
import ReadingNotice from "./ReadingNotice";
import type { RosterResult } from "./RoomPresence";
import type { RoomPin } from "@/lib/room-pins";
import type { RoomGate } from "@/lib/room-access";
import type { StudioSceneId } from "@/lib/studio/scenes";
import type { Tier } from "@/lib/entitlement";
import type { AfterHoursFeed } from "./AfterHoursDoor";
import type { ReadingNoticeProps } from "./ReadingNotice";
import type { StageEvent } from "./NextEventCard";
import { memberShareFor, type RoomChatConfig } from "@/lib/site-config-rooms";
import "./classroom.css";

/**
 * THE CLASSROOM VANTAGE MOUNT — a classroom is THREE rooms (TASK-184,
 * 0018.06.18 a₿, the Admiral's ruling; born C4 of
 * loves-desk-and-classroom-plan.md): **Stage** (the Video layout's shape —
 * live embed, the chat beside it, who's-here folded in as the roster),
 * **Lesson Path** (recordings + previous sessions + the Materials merged
 * in as resources), **The Circle** (the weekly ribbon over the month, the
 * classrooms strip in the standard card layout). The Sanctuary and the
 * separate Video/Materials/People vantages retired — a stale stored pick
 * resolves to the Stage in vantage.ts, never a 404.
 *
 * Sits at `/rooms/[slug]`. Reads the SAME `/api/matrix/rooms` feed
 * RoomsShelf.tsx already proves (the Circle's rooms strip) and `/api/live`
 * (the gold live door), then hands the member's chosen vantage
 * (`useRoomVantage`) off to one of the three.
 */

export interface RoomCardFeedItem {
  slug: string;
  alias: string;
  title: string;
  kind: "class" | "community";
  minTier: string;
  neededName: string | null;
  open: boolean;
}
export interface RoomsFeed {
  signedIn: boolean;
  handle: string | null;
  tier: string | null;
  tierName: string | null;
  rooms: RoomCardFeedItem[];
}
export interface LiveFeed {
  ok: boolean;
  live: boolean;
  kind: "class" | "community" | null;
  room: string | null;
  roomTitle: string | null;
  startedAt: number | null;
  /** TASK-251: the studio doc's active FULL scene (starting/brb/ending) or
   *  null — polled every 20s (same s-maxage=15 cache as the rest of this
   *  feed) so the Stage's video slot can react when Love changes it while
   *  a viewer watches. The room page's own SSR `fullScene` prop below
   *  carries the first paint; this poll carries the updates. */
  scene: Extract<StudioSceneId, "starting" | "brb" | "ending"> | null;
  /** TASK-236: the after-hours door's own state — the SAME live flag's
   *  `afterHours` field, resolved into words server-side. null when unset
   *  or cleared (the room closing clears it for free too). No SSR first
   *  paint (unlike `scene`) — the door is purely poll-driven, the same 20s
   *  breath as the rest of this feed. */
  afterHours: AfterHoursFeed | null;
  /** Heart Field phase 1: the room whose stage carries the open weekly
   *  Reading door (a slug), else null — /api/live's `stageRoom`. */
  stageRoom?: string | null;
}

/** Heart Field phase 1 (item 7): the stage's "next here" event — today the
 *  weekly reading on the reading room; null elsewhere until phase 2's
 *  room calendar feeds it. */
export function stageEventFrom(reading: ReadingNoticeProps | null | undefined): StageEvent | null {
  if (!reading?.schedule.on || !reading.next) return null;
  return { title: "The weekly reading with Love", startsAtMs: reading.next.startsAtMs, tz: reading.schedule.tz };
}

/** Heart Field phase 1: this room's stage is live for THIS viewer — the
 *  poll's flag naming this room, or (for the host, right after her own
 *  press) her optimistic override until the next poll agrees. */
export function stageLive(live: Pick<LiveFeed, "live" | "room"> | null, slug: string, override: boolean | null): boolean {
  if (override !== null) return override;
  return !!live?.live && live.room === slug;
}

interface Props {
  slug: string;
  alias: string;
  title: string;
  kind: "class" | "community";
  pin: RoomPin | null;
  /** the class archive, round 2 (pac's marks, 2026-12-08): the room's
   *  Coming up / latest class / Past classes, drawn by the room page and
   *  shown at the top of the Lesson Path tab, not under the stage. */
  lessonPathClasses?: ReactNode;
  /** TASK-146: pass-through only — the room page's own site-switches read,
   *  handed to the Stage so it can mount the live embed. See
   *  RoomVideoSlot's docblock for why this client tree never imports
   *  live.ts's liveRoomName() directly. */
  jitsiDomain?: string;
  liveRoom?: string;
  /** TASK-174: pass-through only — the room page's gate decision
   *  (room-access.ts's roomGate, computed server-side), riding ALL THREE
   *  vantages (TASK-184): the Stage's video slot, the Lesson Path's
   *  recordings, the Circle's events all follow the SAME door as the chat. */
  door?: RoomGate;
  doorPackage?: string | null;
  /** TASK-184 · the 429 hunt: the page's ONE roster/presence read per open
   *  (matrix.ts's rosterForRequest — per-request cached, bot-seat), handed
   *  to the Stage's roster. null = the gate closed the room for this
   *  visitor and no read was taken. */
  roster?: RosterResult | null;
  /** TASK-245: pass-through only, the room page's site-switches read
   *  (same shape as jitsiDomain/liveRoom above) — which rail the Stage's
   *  video slot draws and, on the vdo rail, the studio's own address. */
  rail?: "jitsi" | "vdo" | "static";
  vdoHost?: string;
  studioRoom?: string;
  /** TASK-305 (Seam, flagged in work-claims/task-305.md — this file isn't
   *  in the lane's OWNS, but is the only pass-through path to
   *  RoomVideoSlot's view-link mint): pass-through only, same shape as
   *  vdoHost/studioRoom above — the room's derived password
   *  (`live.ts`'s studioRoomKey), or absent when SEAT_SECRET isn't set. */
  roomKey?: string;
  /** TASK-245: pass-through only — the room page's own derivation off the
   *  director's guest roster, handed to the Stage's gallery. */
  onCameraMxids?: readonly string[];
  /** TASK-245: present souls who ARE the stage (the director by name) — never a gallery tile. */
  stageMxids?: readonly string[];
  /** TASK-249: pass-through only — the room page's own derivation: this
   *  viewer's own camera door, set only when Love named THEM as today's
   *  guest and they're present on camera. Null = nothing rendered. */
  cameraDoor?: string | null;
  /** TASK-251: pass-through only — the room page's own derivation off the
   *  studio doc's activeScene (null unless its kind is `full`), the FIRST
   *  paint of what `LiveFeed.scene`'s poll keeps current afterward. */
  fullScene?: Extract<StudioSceneId, "starting" | "brb" | "ending"> | null;
  /** TASK-251: pass-through only — the studio doc's own show title/start
   *  time/after-hours line, SSR'd once alongside fullScene (never
   *  re-polled — only the scene id itself updates live, see LiveFeed.scene). */
  fullSceneShowTitle?: string;
  fullSceneStartsAt?: string;
  fullSceneAfterHoursLine?: string;
  /** TASK-236: this visitor's own signed-in state + tier, server-derived
   *  (the room page's `session`/`visitorTier`) — the after-hours door's own
   *  gate (its target room is a DIFFERENT room than this one, so it can't
   *  reuse `door` above). */
  signedIn?: boolean;
  viewerTier?: Tier | null;
  /** TASK-382: pass-through only — the room page's own T-381 schedule read
   *  (`SiteConfig.reading`, or the reader's own default) plus the ONE
   *  server clock reading (`asOfMs`) both it and `nextReading` used, so the
   *  notice's first paint never calls `Date.now()` itself. Null off the
   *  reading room; the notice mounts only while this AND `!thisRoomLive`
   *  both hold (below). */
  reading?: ReadingNoticeProps | null;
  /** TASK-387: pass-through only -- the room page's own T-387 rooms-map
   *  read (`SiteConfig.rooms`), off the SAME `switches` its sibling props
   *  above already ride (Ground, "First paint" -- zero new server fetch).
   *  Absent slug or absent map reads as chat ON (Named decision D). The
   *  poll below re-reads the live map so an operator's mid-session flip
   *  (Named decision A, the saved switch IS the session switch) reaches
   *  every open room page within about one tick. */
  chatHidden?: boolean;
  /** Heart Field phase 1: the call name this viewer wears (never an email) */
  displayName?: string;
  /** Heart Field phase 1 (item 1): "host" for an operator session */
  callView?: "member" | "host";
  /** block 979,318: the recordings flag is on (and this viewer has the
   *  call) — Love's Host card carries Record / Stop */
  recordingOn?: boolean;
  /** Heart Field phase 1 (item 4): first paint of the room's share switch */
  memberShare?: boolean;
  /** Heart Field phase 1: the host's own direct link to the call */
  directCallUrl?: string | null;
  /** block 980,0xx (lane oc-class-page-template): THE CLASS PAGE. Set, the
   *  room template draws one class: the Stage only (no tab bar — the room
   *  page keeps the Lesson Path and the Circle), the Host card opens the
   *  room FOR this class, `stageEvent` is the class itself before it
   *  starts, `idleStage` its replay after, and `classPanel` (the class's
   *  own box: about, files and links, Love's notes) sits under the stage. */
  classMode?: { id: string; title: string; stageEvent: StageEvent | null; idleStage?: ReactNode; classPanel?: ReactNode };
}

/** TASK-387 (review fold, Build 6) -- the ONE decision the poll's added
 *  fetch makes for `chatHidden`, pulled out of the effect so it is
 *  testable without React or timers: a stale reply (an EARLIER tick's
 *  response landing after a LATER tick already became "latest") is
 *  ignored outright, keeping whatever is already current; otherwise the
 *  room's own `rooms[slug].chat === "hidden"` reading wins (absent slug
 *  or absent map = chat on, Named decision D -- the SAME rule the room
 *  page's server-side first paint applies). Called only from inside the
 *  poll's own `if (alive && d?.ok)` guard (mirroring the existing
 *  `setLive` call exactly), so a failed fetch or a non-2xx reply never
 *  even reaches here -- a network hiccup can never flip a hidden room
 *  back visible (Ground). */
export function nextChatHidden(
  prev: boolean,
  tick: number,
  latestTick: number,
  config: { rooms?: Record<string, { chat?: "on" | "hidden" }> },
  slug: string,
): boolean {
  if (tick !== latestTick) return prev; // a stale reply -- a newer tick already decided
  return config.rooms?.[slug]?.chat === "hidden";
}

export default function ClassroomView({ slug, alias, title, kind, pin, jitsiDomain, liveRoom, door, doorPackage, roster, rail, vdoHost, studioRoom, roomKey, onCameraMxids, stageMxids, fullScene, fullSceneShowTitle, fullSceneStartsAt, fullSceneAfterHoursLine, signedIn, viewerTier, chatHidden: chatHiddenProp, displayName, callView, recordingOn, memberShare: memberShareProp, directCallUrl, lessonPathClasses, classMode, reading, cameraDoor }: Props) {
  const [pickedVantage] = useRoomVantage();
  /* a class page is the Stage, whatever tab the member last left the room on */
  const vantage = classMode ? "stage" : pickedVantage;
  const [feed, setFeed] = useState<RoomsFeed | null>(null);
  const [live, setLive] = useState<LiveFeed | null>(null);
  /* TASK-387: starts from the server's own first-paint prop (Named
   *  decision C) -- a client-only fetch would flash the chat visible on
   *  every load of a hidden room, the one state Love explicitly never
   *  wants shown. The poll below keeps it current afterward. */
  const [chatHidden, setChatHidden] = useState(!!chatHiddenProp);
  /* Heart Field phase 1 (item 4): the room's share switch — first paint
     from the server, kept current by the SAME /api/admin/site read the
     chat switch rides (no new poll). */
  const [memberShare, setMemberShare] = useState(!!memberShareProp);
  /* the host's own optimistic live state after a press, cleared as soon as
     the poll agrees (stageLive above) */
  const [liveOverride, setLiveOverride] = useState<boolean | null>(null);
  /* the poll effect below keeps its ORIGINAL `[]` deps (byte-identical --
     OWNS) -- a ref, not a dependency, is what lets its closure read the
     CURRENT slug without re-running the effect on every prop change. Kept
     current from its OWN effect (react-hooks/refs: a ref may never be
     written during render itself), never inside the poll effect. */
  const slugRef = useRef(slug);
  useEffect(() => {
    slugRef.current = slug;
  });

  useEffect(() => {
    let alive = true;
    fetch("/api/matrix/rooms", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (alive && d?.ok) setFeed(d); })
      .catch(() => {});
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    let alive = true;
    let latestTick = 0;
    function poll() {
      const tick = ++latestTick;
      fetch("/api/live", { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (alive && d?.ok) {
            setLive(d);
            /* Heart Field phase 1: the poll caught up with the host's own
               press — drop the optimistic override */
            setLiveOverride((prev) => (prev !== null && (!!d.live && d.room === slugRef.current) === prev ? null : prev));
          }
        })
        .catch(() => {});
      /* TASK-387: rides the SAME tick as the /api/live fetch above --
         one new fetch inside the existing poll, zero new timers (the
         poll law, K93's own ruling: "name the poll; no new poll"). The
         PUBLIC, no-auth half of /api/admin/site (NavMenu.tsx's and
         SiteFooter.tsx's own fetch idiom, T-385's useReadingSchedule
         hook reads the same route). */
      fetch("/api/admin/site", { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          /* the SAME `if (alive && d?.ok) set…` shape the /api/live
             fetch above already uses -- a failed fetch or a non-2xx
             reply just never calls the setter, so `chatHidden` keeps
             its last valid value (never flips a hidden room back
             visible from an error, Ground). */
          if (alive && d?.ok) {
            setChatHidden((prev) => nextChatHidden(prev, tick, latestTick, d.config, slugRef.current));
            if (tick === latestTick) {
              setMemberShare(memberShareFor(d.config?.rooms as Record<string, RoomChatConfig> | undefined, slugRef.current));
            }
          }
        })
        .catch(() => {});
    }
    poll();
    const timer = setInterval(poll, 20_000);
    return () => { alive = false; clearInterval(timer); };
  }, []);

  const thisRoomLive = stageLive(live, slug, liveOverride);
  /* Heart Field phase 1 (item 2): the open weekly Reading door plays on
     this room's stage — the "next reading" notice steps aside for it */
  const readingOnStage = !!live?.stageRoom && live.stageRoom === slug;
  const liveElsewhere = live?.live && live.room && live.room !== slug ? live.roomTitle : null;
  /* TASK-251: first paint = the room page's own SSR derivation (fullScene
     prop); once the poll above answers, its `scene` field takes over — the
     doc can change while a viewer watches. */
  const activeFullScene = live ? live.scene : fullScene ?? null;

  return (
    <div>
      {!classMode && <div className="cls-bar">
        {/* TASK-465 (block 968,561): the Playground room's own Stage tab
            reads "The Playground" — every other room keeps "Stage".
            Love's marks (block 979,231): the Heart Field's own Stage tab
            reads "The Playground" too (stageIsThePlayground).
            Round 2 (pac's pin on pair 02, 2026-12-08): the TAB says
            "Playground" (no "The") so the three tabs fit one row on a
            390 phone; sentences elsewhere keep "The Playground". */}
        <VantageSwitcher stageLabel={stageIsThePlayground(slug) ? "Playground" : undefined} />
      </div>}

      {/* TASK-382: the next-reading notice — vantage-independent (shows
          above whichever of Stage/Lesson Path/Circle is picked), gated OUT
          the instant the room's own live poll (thisRoomLive, above) says
          Love is live. */}
      {/* Heart Field phase 1 (item 7): on the Stage the next-event card
          inside the stage carries the same news, and while the reading
          plays on this stage there is no "next" to announce. */}
      {vantage !== "stage" && !readingOnStage && (
        <>{reading && !thisRoomLive && <ReadingNotice schedule={reading.schedule} next={reading.next} asOfMs={reading.asOfMs} />}</>
      )}

      {/* TASK-184: exactly three vantages, in the ruling's order */}
      {vantage === "stage" && (
        <StageView slug={slug} alias={alias} title={title} kind={kind} pin={pin} live={thisRoomLive} jitsiDomain={jitsiDomain} liveRoom={liveRoom} door={door} doorPackage={doorPackage} roster={roster} rail={rail} vdoHost={vdoHost} studioRoom={studioRoom} roomKey={roomKey} onCameraMxids={onCameraMxids} stageMxids={stageMxids} cameraDoor={cameraDoor} fullScene={activeFullScene} fullSceneShowTitle={fullSceneShowTitle} fullSceneStartsAt={fullSceneStartsAt} fullSceneAfterHoursLine={fullSceneAfterHoursLine} afterHours={live?.afterHours ?? null} signedIn={signedIn} viewerTier={viewerTier} chatHidden={chatHidden} displayName={displayName} callView={callView} recordingOn={recordingOn} memberShare={memberShare} directCallUrl={directCallUrl ?? null} nextEvent={classMode ? classMode.stageEvent : stageEventFrom(reading)} readingOnStage={readingOnStage} liveElsewhere={liveElsewhere ?? null} onHostChanged={(next) => { if (next.live !== undefined) setLiveOverride(next.live); if (next.memberShare !== undefined) setMemberShare(next.memberShare); }} classId={classMode?.id} classTitle={classMode?.title} idleStage={classMode?.idleStage} />
      )}
      {classMode?.classPanel}
      {vantage === "lesson" && lessonPathClasses}
      {vantage === "lesson" && <LessonPathView slug={slug} alias={alias} title={title} kind={kind} door={door} doorPackage={doorPackage} chatHidden={chatHidden} />}
      {vantage === "circle" && <CircleView feed={feed} live={live} activeSlug={slug} slug={slug} title={title} door={door} doorPackage={doorPackage} />}
    </div>
  );
}
