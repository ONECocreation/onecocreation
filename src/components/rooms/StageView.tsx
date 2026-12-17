"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import RoomVideoSlot from "./RoomVideoSlot";
import RoomPresence, { type RosterResult } from "./RoomPresence";
import StageChat from "./StageChat";
import { deriveResources, ResourcesCard } from "./LessonPathView";
import AfterHoursDoor, { type AfterHoursFeed } from "./AfterHoursDoor";
import Stage2Door from "./Stage2Door";
import StoryTimePill from "./StoryTimePill";
import PlaygroundDoor from "./PlaygroundDoor";
import RoomHostControls from "./RoomHostControls";
import { RecordControl } from "./RoomRecording";
import type { StageEvent } from "./NextEventCard";
import JitsiRoom from "../booking/JitsiRoom";
import LiveRoomBridge from "../live/LiveRoomBridge";
import { useLiveRooms, type LiveRoomIdentity } from "../live/LiveRoomContext";
import { stage1WatchTarget } from "../reading/ReadingStage";
import { READING_ROOM_SLUG, PLAYGROUND_ROOM_SLUG, stageIsThePlayground } from "@/lib/reading-room";
import type { MaterialItem } from "@/lib/class-materials";
import type { RoomPin } from "@/lib/room-pins";
import type { RoomGate } from "@/lib/room-access";
import type { StudioSceneId } from "@/lib/studio/scenes";
import type { Tier } from "@/lib/entitlement";

/**
 * TASK-450 pickup (Number One's fix round, block 968,393): the stage's ONE
 * precedence decision, pure — a joined Stage 2 owns the video region, else
 * a playing story, else the room's own slot; the chat steps aside ONLY
 * while the story owns the stage (ruling 2), never during Stage 2 even if
 * a story room lingers for one render. Exported so the static tests can
 * drive every combination without running effects.
 */
export function storyStage(s: { stage2Room: string | null; storyRoom: string | null; chatHidden: boolean }) {
  const video: "stage2" | "story" | "slot" = s.stage2Room ? "stage2" : s.storyRoom ? "story" : "slot";
  return { video, chatOff: s.chatHidden || video === "story" };
}

/**
 * THE STAGE (TASK-184, 0018.06.18 a₿ — the Admiral's three-rooms ruling:
 * "Video and stage are basically the same — the Video layout wins"; born
 * TASK-123, made the opening vantage TASK-149). The VIDEO layout's shape:
 * the live embed leads FULL-WIDTH (RoomVideoSlot, riding the T-146
 * jitsiDomain/liveRoom props and the T-174 gate), and beneath it the room's
 * own chat (StageChat → the SAME RoomView — never a second chat) sits
 * BESIDE who's-here — People folds in here as the roster (RoomPresence,
 * fed the page's ONE per-open roster read — the 429 hunt, see that
 * component's docblock).
 *
 * The Sanctuary's pinned welcome folds in here too (the Sanctuary vantage
 * retired; its chat always WAS this chat): "📌 from Love" rides atop the
 * stage when the operator has pinned one.
 *
 * TASK-213 (0018.06.23 a₿, Love's call #21 — "video on top, resources,
 * chat"): a RESOURCES row rides between the video and the chat/people row —
 * the exact `ResourcesCard` the Lesson Path already renders (`LessonPathView`'s
 * exported card + `deriveResources`, reused rather than re-spelled), fed by
 * its own read of the SAME per-room materials feed the Lesson Path reads
 * (`/api/rooms/[slug]/materials`, already self-gated — a closed room answers
 * `open:false` rather than a 403, the fetch costs nothing to duplicate here).
 * Gated identically to the chat/people below it: a closed room takes no
 * read. Empty resources render nothing (derive-or-dash) — never an empty box.
 *
 * TASK-236 (0018.06.23 a₿): a NEW region rides right after the video — the
 * after-hours door (AfterHoursDoor.tsx, its own client leaf, its own
 * region wrapper). It is NOT threaded into RoomVideoSlot: that component's
 * Jitsi branch is byte-pinned (tests/stage-shows-the-studio.test.ts), so
 * this is a sibling region instead of a rewrite.
 */
export default function StageView({
  slug, alias, title, kind, pin, live, jitsiDomain, liveRoom, door, doorPackage, roster, rail, vdoHost, studioRoom, roomKey, onCameraMxids, stageMxids, cameraDoor,
  fullScene, fullSceneShowTitle, fullSceneStartsAt, fullSceneAfterHoursLine, afterHours, signedIn, viewerTier, chatHidden,
  displayName, callView, recordingOn, memberShare, directCallUrl, nextEvent, readingOnStage, liveElsewhere, onHostChanged,
  classId, classTitle, idleStage,
}: {
  slug: string;
  alias: string;
  title: string;
  kind: "class" | "community";
  /** the room's pinned welcome (the retired Sanctuary's "from Love" card) */
  pin?: RoomPin | null;
  live: boolean;
  /** T-146 follow-through: the live stage rides every vantage, not only Video */
  jitsiDomain?: string;
  liveRoom?: string;
  /** TASK-174 minimal-forced-edit: pass-through only — the room page's gate
   *  decision for this visitor, so the video slot follows the SAME door as
   *  the chat below it (room-access.ts's shared words). */
  door?: RoomGate;
  doorPackage?: string | null;
  /** TASK-184: the page's ONE roster/presence read per open — null when the
   *  gate closed the room for this visitor (no read taken, the soft line).
   *  TASK-245: also the video slot's gallery source (RoomPresence and the
   *  gallery share this ONE read, never a second one). */
  roster?: RosterResult | null;
  /** TASK-245: pass-through only, same shape as jitsiDomain/liveRoom above —
   *  the room page's site-switches read, handed to the Stage so the video
   *  slot can pick its rail. */
  rail?: "jitsi" | "vdo" | "static";
  vdoHost?: string;
  studioRoom?: string;
  /** TASK-305 (Seam, flagged in work-claims/task-305.md): pass-through
   *  only, same shape as vdoHost/studioRoom — the room's derived password,
   *  handed to the video slot's view-link mint. */
  roomKey?: string;
  /** TASK-245: pass-through only — the room page's own derivation off the
   *  director's guest roster (who Love actually arranged to be on camera
   *  today), handed to the video slot's gallery. */
  onCameraMxids?: readonly string[];
  /** TASK-245: present souls who ARE the stage (the director by name) — never a gallery tile. */
  stageMxids?: readonly string[];
  /** TASK-249: pass-through only — this viewer's own camera door, set
   *  only when Love named THEM as today's guest and they're present on
   *  camera. Null/absent = nothing rendered. */
  cameraDoor?: string | null;
  /** TASK-251: pass-through only — the room page's own derivation off the
   *  studio doc's activeScene (null unless its kind is `full`), handed to
   *  the video slot so it can swap the `?view=host` iframe for the site's
   *  own FullScene, inline. */
  fullScene?: Extract<StudioSceneId, "starting" | "brb" | "ending"> | null;
  fullSceneShowTitle?: string;
  fullSceneStartsAt?: string;
  fullSceneAfterHoursLine?: string;
  /** TASK-236: the after-hours door's own polled state — pass-through only,
   *  the room page's `/api/live` poll (ClassroomView) resolved into words
   *  server-side. null = unset or cleared, the door renders nothing. */
  afterHours?: AfterHoursFeed | null;
  /** TASK-236: this viewer's own signed-in state + tier — the after-hours
   *  door's own gate (its target room differs from this Stage's own room,
   *  so it can't reuse `door` above). */
  signedIn?: boolean;
  viewerTier?: Tier | null;
  /** TASK-387: pass-through only -- ClassroomView's own state (the saved
   *  per-room switch, kept current by its 20s poll). A hidden chat
   *  renders NO `.cl-area-chat` region at all -- the video takes the
   *  width (M4) -- never a collapsed/muted chat. Absent = today's
   *  behavior (the chat mounts). */
  chatHidden?: boolean;
  /** Heart Field phase 1: pass-through to the video slot — the viewer's
   *  call name (never an email), the call view ("host" for an operator
   *  session), the room's share switch, the next-event card's event. */
  displayName?: string;
  callView?: "member" | "host";
  /** block 979,318: the recordings flag is on — Record / Stop in the Host card */
  recordingOn?: boolean;
  memberShare?: boolean;
  /** the host's own direct link to the call (operators only) */
  directCallUrl?: string | null;
  nextEvent?: StageEvent | null;
  /** /api/live says the weekly Reading plays on this stage */
  readingOnStage?: boolean;
  /** another room holds the live flag (its title) — for the host card */
  liveElsewhere?: string | null;
  /** the host card's optimistic update, lifted to ClassroomView */
  onHostChanged?: (next: { live?: boolean; memberShare?: boolean }) => void;
  /** block 980,0xx: the stage sits on a class page (Host card opens FOR it) */
  classId?: string;
  classTitle?: string;
  /** block 980,0xx: what the stage shows while the room is NOT live, in
   *  place of the dark slot (the class's replay once it is up) */
  idleStage?: ReactNode;
}) {
  const gated = !!door && door !== "open";
  const [items, setItems] = useState<MaterialItem[] | null>(null);
  /* TASK-392: the Stage 2 pilot's own join state — set the instant the
   *  member's fresh click-time re-check (Stage2Door.tsx) clears, cleared
   *  by the always-visible "Leave Stage 2" control below (JitsiRoom.tsx
   *  gives its parent no ended/failed callback, confirmed absent this
   *  session — this is the ONLY reset path, not a redundant one). */
  const [stage2Room, setStage2Room] = useState<string | null>(null);
  /* TASK-450 (block 968,370; K124 §T-450 + the Admiral's ruling 2, block
   *  968,357 — "the story time pill button added to the heartfield … the
   *  stage in the heartfield … leave the chat off for now in that stage
   *  area"): while Stage 1 is published, the free reading room offers the
   *  reading on its OWN stage — the same one-way watch /reading uses
   *  (T-639, K184: joined through `LiveRoomBridge`; the JitsiViewer
   *  itself lives in the layout-owned dock — Guest by design: the one-way
   *  embed has no roster to be named on, so no name prop is ever handed
   *  over). `storyOpen` is DISPLAY-ONLY
   *  (the poll below, fail-closed from its closed initial state);
   *  `storyRoom` + `storyDomain` mount ONLY from the click's own fresh
   *  re-check — the wire's jitsiDomain rides WITH the room name, the pair
   *  never splits (api/stage1/route.ts's own comment). `storyNote` is the
   *  one-line honest word when the picture can't load. */
  const [storyOpen, setStoryOpen] = useState(false);
  const [storyRoom, setStoryRoom] = useState<string | null>(null);
  const [storyDomain, setStoryDomain] = useState<string | null>(null);
  const [storyNote, setStoryNote] = useState<string | null>(null);
  /* the joined Stage 2 room as the click handler sees it (pickup fix) */
  const stage2RoomRef = useRef<string | null>(null);
  /* T-639 (K184, block 972,965): the story's one-way watch mounts in the
     layout-owned DOCK now (LiveRoomDock.tsx) — the live-room store is
     ref-read so the pinned callback shapes below stay exact, and
     storyIdentityRef carries the story's identity for the two dismissal
     paths that never get a Jitsi farewell (the stage closing under a
     playing story, and a Stage 2 join taking the stage). Named liveStore:
     `live` is already this component's own live-show prop. */
  const liveStore = useLiveRooms();
  const liveRef = useRef(liveStore);
  useEffect(() => {
    liveRef.current = liveStore;
  });
  const storyIdentityRef = useRef<LiveRoomIdentity | null>(null);
  useEffect(() => {
    storyIdentityRef.current = storyRoom ? { kind: "watch", domain: storyDomain ?? "", room: storyRoom } : null;
  }, [storyRoom, storyDomain]);

  useEffect(() => {
    if (gated) return; // the gate closed — no fetch, same law as the Lesson Path
    let alive = true;
    fetch(`/api/rooms/${encodeURIComponent(slug)}/materials`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : { ok: false }))
      .then((d) => { if (alive) setItems(d?.ok && d.open ? (d.items ?? []) : []); })
      .catch(() => { if (alive) setItems([]); });
    return () => { alive = false; };
  }, [slug, gated]);

  /* TASK-450: ONE new poll, gated to the reading room's slug (the same
     guard the Stage2Door mount wears below) — ClassroomView.tsx's
     /api/live idiom verbatim: 20 s, no-store, a missed/failed poll keeps
     the last-known display state and NEVER mounts anything. The poll's
     only say is whether the Story time pill renders; the click below is
     the only mount path (the fail-closed law). */
  useEffect(() => {
    if (slug !== READING_ROOM_SLUG) return;
    let alive = true;
    function poll() {
      fetch("/api/stage1", { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (!alive || !d?.ok) return;
          const open = d.phase === "published";
          setStoryOpen(open);
          /* pickup fix: the stage closed under a playing story — the
             viewer leaves on THIS poll (stage1.ts closeStage1: "the
             viewers' own next poll is what removes them"; ReadingStage's
             own published→closed branch), and the note retires with it */
          if (!open) {
            /* T-639: the dock forgets the session outright — a stage
               closed server-side is not a leave, so there is no rejoin
               offer (the embed never fired its own farewell here). */
            liveRef.current?.dismissIf(storyIdentityRef.current);
            setStoryRoom(null);
            setStoryDomain(null);
            setStoryNote(null);
          }
        })
        .catch(() => {});
    }
    poll();
    const timer = setInterval(poll, 20_000);
    return () => { alive = false; clearInterval(timer); };
  }, [slug]);

  /* TASK-450: the pill's CLICK authorizes — a FRESH, uncached re-check at
     the instant of the click, mounted only through the imported
     stage1WatchTarget (ReadingStage.tsx's own Watch pattern; the house's
     one-decision law — imported, never re-implemented here). A null
     target mounts NOTHING: the stage moved under the click, and the
     poll's next tick retires the pill if it closed. */
  async function storyTime() {
    try {
      const res = await fetch("/api/stage1", { cache: "no-store" });
      const body = res.ok ? ((await res.json()) as Parameters<typeof stage1WatchTarget>[0]) : null;
      const target = stage1WatchTarget(body);
      /* pickup fix: a Stage 2 join that landed while this fetch was in
         flight owns the stage — the late answer mounts nothing */
      if (stage2RoomRef.current) return;
      if (target && typeof body?.jitsiDomain === "string" && body.jitsiDomain.length > 0) {
        setStoryRoom(target);
        setStoryDomain(body.jitsiDomain);
        setStoryNote(null); // a successful mount retires the honest note
      }
    } catch {
      /* T-454: a click that fails after Stage 2 took the stage says nothing */
      if (!stage2RoomRef.current) setStoryNote("The reading's picture couldn't load here — try again.");
    }
  }

  /* Heart Field phase 1 (item 2; pac's ruling 2: "when Love goes live from
     the site, the weekly reading also plays on the Heart Field stage"):
     NO CLICK. The moment the poll sees the Reading door published, the
     stage runs the SAME fresh, authorizing re-check the pill runs
     (storyTime above — stage1WatchTarget, the signed-in /api/stage1), so
     the mount path is unchanged; only who presses it is. A member who
     hangs up has chosen to leave: `storyDismissedRef` holds it until the
     door closes, and the pill stays as their way back in. The host (an
     operator session) is never auto-joined as a watcher. */
  const storyDismissedRef = useRef(false);
  const storyTimeRef = useRef(storyTime);
  useEffect(() => {
    storyTimeRef.current = storyTime;
  });
  useEffect(() => {
    if (!storyOpen) {
      storyDismissedRef.current = false;
      return;
    }
    if (callView === "host" || live || stage2Room || storyRoom || storyDismissedRef.current) return;
    void storyTimeRef.current();
  }, [storyOpen, callView, live, stage2Room, storyRoom]);

  /* TASK-450: the hangup (the viewer's own OR the host ending the call)
     IS the way back — JitsiViewer's own toolbar (fullscreen + hangup) is
     the whole control surface, no page buttons under the stage (the
     Admiral's Jitsi-toolbar-only law, block 968,349). */
  /* pickup fix: STABLE identities — JitsiViewer's boot effect depends on
     [domain, room, onEnded, onFailed], and ClassroomView's 20 s /api/live
     tick re-renders this component; plain functions here tore the viewer
     down and rejoined the room on every tick (ReadingStage's own
     useCallback idiom, markEnded). Setter-only bodies, so [] is exact. */
  const storyEnded = useCallback(() => {
    storyDismissedRef.current = true; // Heart Field phase 1: their choice holds
    setStoryRoom(null);
    setStoryDomain(null);
  }, []);

  /* TASK-450: the script itself failed to load — the stage clears and
     the honest one-line note stands where the pill stood until the next
     successful mount. */
  const storyFailed = useCallback(() => {
    setStoryRoom(null);
    setStoryDomain(null);
    setStoryNote("The reading's picture couldn't load here — try again.");
  }, []);

  /* pickup fix: joining Stage 2 hands it the whole stage — the story's
     room is forgotten, so Leave Stage 2 lands on the room's own slot (and
     the pill, if the reading is still on) and NEVER remounts a stale
     Stage 1 room without a fresh click (ReadingStage.joinStage2's
     setWatching(false)). The ref lets an in-flight storyTime() see it. */
  const joinStage2 = useCallback((room: string) => {
    stage2RoomRef.current = room;
    /* T-639: the story hands the stage over — the dock forgets its
       session outright (no rejoin offer; the guest chose another room). */
    liveRef.current?.dismissIf(storyIdentityRef.current);
    setStoryRoom(null);
    setStoryDomain(null);
    setStoryNote(null); // T-454: nothing to "try again" during Stage 2
    setStage2Room(room);
  }, []);
  useEffect(() => {
    stage2RoomRef.current = stage2Room;
  }, [stage2Room]);

  /* TASK-450 (ruling 2 — "leave the chat off for now in that stage
     area"): the chat steps aside ONLY while the reading owns the stage;
     every other state (nothing playing, Stage 2 joined, the operator's
     saved switch either way) renders exactly as today. LOCAL to this
     component — the switch and ClassroomView are untouched. */
  const { chatOff } = storyStage({ stage2Room, storyRoom, chatHidden: !!chatHidden });

  const resources = deriveResources(items ?? []);

  return (
    <div>
      {pin?.text && (
        <div className="card" style={{ padding: "14px 18px", marginBottom: 20, background: "rgba(217,178,78,.1)", border: "1px solid rgba(217,178,78,.45)" }}>
          <p style={{ margin: 0, fontSize: ".62rem", fontWeight: 700, letterSpacing: ".08em", textTransform: "uppercase", color: "var(--gold-deep)" }}>
            📌 from Love
          </p>
          <p style={{ margin: "6px 0 0", whiteSpace: "pre-line", color: "var(--ink-body)", fontSize: ".9rem" }}>{pin.text}</p>
        </div>
      )}
      {callView === "host" && (
        <RoomHostControls
          slug={slug}
          roomTitle={title}
          live={live}
          liveElsewhere={liveElsewhere ?? null}
          memberShare={!!memberShare}
          directCallUrl={directCallUrl ?? null}
          onChanged={(next) => onHostChanged?.(next)}
          record={recordingOn && liveRoom ? <RecordControl slug={slug} liveRoom={liveRoom} /> : null}
          classId={classId}
          classTitle={classTitle}
        />
      )}
      <div className={`cl-grid-stage${chatOff ? " cl-grid-stage--no-chat" : ""}`}>
        <div role="region" className="cl-region cl-area-video" data-region="video" aria-label="Video">
          {stage2Room ? (
            <>
              {/* TASK-392: the ONLY reset path back to Stage 1 — required,
                  not decorative (Stage2Door itself renders null while
                  joined, and JitsiRoom.tsx exposes no ended/failed callback
                  to its parent). Never hidden, never conditional. */}
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setStage2Room(null)}>
                Leave the Playground · back to the reading
              </button>
              <JitsiRoom domain={jitsiDomain ?? ""} room={stage2Room} displayName={undefined} />
            </>
          ) : storyRoom ? (
            /* TASK-450: the reading on the room's OWN stage — the same
               one-way watch as /reading (Guest, the T-448 keys,
               untouched), framed by the reading's own .kit-stage-media
               (an EXISTING class: the seat is position:relative and
               needs a positioned 16:9 parent; no new CSS, no inline
               style — the drift ceiling holds).
               T-639 (K184, block 972,965): the embed itself lives in the
               layout-owned DOCK now — this bridge joins the live-room
               store, reports this seat's rect for the dock's stage mode,
               and keeps the watch playing across client navigation.
               LiveRoomDock.tsx carries the real JitsiViewer (pinned in
               tests/jitsi-embed-options-477.test.ts). */
            <div className="kit-stage-media kit-call-tall">
              <LiveRoomBridge
                kind="watch"
                domain={storyDomain ?? ""}
                room={storyRoom}
                title="the reading"
                homePath={`/rooms/${slug}`}
                homeLabel={`Back to ${title}`}
                onEnded={storyEnded}
                onFailed={storyFailed}
              />
            </div>
          ) : idleStage && !live ? (
            /* block 980,0xx: a class page after the class — the replay
               holds the stage until the room goes live again */
            <div className="card cl-video-slot">
              <h3 className="cl-video-title">{classTitle || title}</h3>
              {idleStage}
            </div>
          ) : (
            <RoomVideoSlot live={live} roomTitle={title} stageWord={stageIsThePlayground(slug) ? "The Playground" : undefined} jitsiDomain={jitsiDomain} liveRoom={liveRoom} door={door} doorPackage={doorPackage} rail={rail} vdoHost={vdoHost} studioRoom={studioRoom} roomKey={roomKey} roster={roster} onCameraMxids={onCameraMxids} stageMxids={stageMxids} cameraDoor={cameraDoor} fullScene={fullScene} fullSceneShowTitle={fullSceneShowTitle} fullSceneStartsAt={fullSceneStartsAt} fullSceneAfterHoursLine={fullSceneAfterHoursLine} displayName={displayName} callView={callView} allowShare={!!memberShare} nextEvent={readingOnStage ? null : (nextEvent ?? null)} />
          )}
        </div>
        <AfterHoursDoor afterHours={afterHours ?? null} signedIn={signedIn} viewerTier={viewerTier} />
        {/* TASK-392/TASK-439: Stage 2 mounts only on the free reading
            room's own Stage — and since block 968,218 (the Admiral's
            ruling 1) the ROUTE admits tier A and above only; the tier
            check lives in /api/stage2, never in this component. */}
        {/* pickup fix: ONE wrapper holds the stage2 grid area for the
            note, the pill and the door — bare grid children auto-placed
            into whichever row sat empty (below chat when the after-hours
            door, Stage 2 and resources all showed). Existing classes
            only: the area's own class + the kit's column flow. The pill
            leads: the reading comes first and plays in the stage above. */}
        {slug === READING_ROOM_SLUG && (
          <div className="cl-area-stage2 kitx-flow">
            {/* TASK-450: the Story time pill rides BESIDE the Stage 2 door
                under the same slug guard (RoomVideoSlot's "● Join Live
                Session" is the pill idiom — the button itself lives in
                StoryTimePill.tsx: the operator census ratchets THIS file's
                buttonFamilies at 1, fewer-never-more). Precedence is honest:
                the room's OWN live show owns its stage (!live), a joined
                Stage 2 owns it (!stage2Room), and a playing reading IS the
                stage (!storyRoom). The honest note stands where the pill
                stood until the next successful mount. */}
            {storyNote && !storyRoom && <p className="kit-text-quiet">{storyNote}</p>}
            {storyOpen && !live && !stage2Room && !storyRoom && (
              /* the bare div keeps the pill CONTENT-SIZED — a flex child
                 would stretch full-width, and the room's own pill idiom
                 (RoomVideoSlot's) is inline */
              <div>
                <StoryTimePill onWatch={() => void storyTime()} />
              </div>
            )}
            <Stage2Door jitsiDomain={jitsiDomain ?? ""} joined={!!stage2Room} onJoin={joinStage2} signedIn={signedIn} />
          </div>
        )}
        {/* TASK-460 (block 968,543, decision cw-playground-where, option B):
            the Weekly Intuitive room's own door to the after-reading call —
            a plain link (PlaygroundDoor.tsx), never wired into this room's
            OWN stage/embed (that was option C, not ruled). Same unused grid
            area the reading room's Stage 2 wrapper above rides — the two
            slugs are mutually exclusive, so the area is never claimed
            twice. */}
        {slug === PLAYGROUND_ROOM_SLUG && (
          <div className="cl-area-stage2 kitx-flow">
            <PlaygroundDoor />
          </div>
        )}
        {resources.length > 0 && (
          <div role="region" className="cl-region cl-area-resources" aria-label="Resources">
            <ResourcesCard resources={resources} />
          </div>
        )}
        {/* TASK-387: hidden means NO chat column at all -- not mounting
            the region, never reaching into StageChat/RoomView.
            TASK-450: the gate consumes the LOCAL chatOff — the chat steps
            aside while the reading owns the stage, and ONLY then. */}
        {!chatOff && (
          <div role="region" className="cl-region cl-area-chat" data-region="chat" aria-label="Chat">
            <StageChat slug={slug} alias={alias} title={title} kind={kind} />
          </div>
        )}
        <div role="region" className="cl-region cl-area-people" data-region="people" aria-label="People">
          <RoomPresence roster={roster ?? null} />
        </div>
      </div>
    </div>
  );
}
