import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { headers } from "next/headers";
import SiteHeader from "@/components/SiteHeader";
import SiteFooter from "@/components/SiteFooter";
import ClassroomView from "@/components/rooms/ClassroomView";
import ClassReplay from "@/components/rooms/ClassReplay";
import ClassWhen from "@/components/rooms/ClassWhen";
import { RecordingLine } from "@/components/rooms/RoomRecording";
import { ClassPanel, classIcsHref, classPagePhase, classStageEvent } from "@/components/rooms/ClassPage";
import { ROOMS } from "@/lib/matrix-rooms";
import { rosterForRequest } from "@/lib/matrix";
import { getPin } from "@/lib/room-pins";
import { getSiteConfig, memberShareFor } from "@/lib/site-config";
import { getLiveState, studioVdoLinks } from "@/lib/live";
import { liveCallRoomName } from "@/lib/live-call-name";
import { memberRoomName } from "@/lib/member-call-name";
import { chatLabel } from "@/lib/call-name";
import { operatorFromCookieHeader } from "@/lib/operator-auth";
import { SPACE_NAME } from "@/lib/identity-config";
import { sessionsFromCookieHeader } from "@/lib/member-auth";
import { tierForSubject } from "@/lib/member-tier";
import { TIERS } from "@/lib/entitlement";
import { recordingsEnabled } from "@/lib/recordings";
import { siteBase } from "@/lib/subscribers";
import { forView, getClass } from "@/lib/class-archive";
import { classGate, CLASS_ID_RE } from "@/lib/class-archive-model";
import { packageDoorLine } from "@/lib/room-access";

export const dynamic = "force-dynamic";

/**
 * /rooms/<slug>/classes/<id> — ONE CLASS'S OWN PAGE, which becomes its
 * archive (pac, 2026-12-08), drawn IN ITS ROOM (block 980,0xx, lane
 * oc-class-page-template: the Heart Field room is the template for every
 * room, #215/#217). The page mounts the room's own ClassroomView in class
 * mode, so it reads as part of the room:
 *  · BEFORE — the dark stage carries the class as its "Next here" card
 *    (day and time in the viewer's own zone), and the class box under it
 *    says what it is, with Add to calendar and anything Love put out.
 *  · DURING — the room's live stage (the Playground look: video, chat,
 *    who's here, the room's resources) plays by itself the moment the room
 *    is live, and the class box holds the files and links she attached.
 *  · AFTER — the replay holds the stage; files and links and Love's notes.
 * An operator (Love) gets the room's Host card: Go live here / End /
 * Record / Members may share. Go live rides the SAME /api/admin/live
 * switch as the room page (so the room and this page both light), naming
 * this class, so the live session and any recording made in it belong to
 * the class (recordings.ts's class tie; the desk lists it first under "Or
 * attach a site recording").
 *
 * THE DOOR IS THE ROOM'S DOOR (room-access.ts's roomGate, through
 * classGate): the tier cascade, Evening Star ⊃ Observer ⊃ Weekly
 * Intuitive ⊃ Heart Field — a member sees their own level and the levels
 * below. Signed out → the sign-in door with ?next= back here (the proxy
 * does it first; this page does it again for a forged cookie). A lower
 * tier sees the package words and NOTHING of the class, not even its
 * title. An operator session opens it whatever her member tier (the room
 * page's own rule). A hidden room, an unknown room or class → 404. Any
 * throw in the session read is "signed out" (fail closed).
 */

/* the package doors (matrix-rooms.ts PACKAGE_FALLBACK mirrors these) */
const PACKAGE_SLUG = { A: "weekly-intuitive", B: "observer", C: "evening-star" } as const;

const bySlug = (slug: string) => ROOMS.find((r) => !r.hidden && r.id.slice(1, r.id.indexOf(":")) === slug);

export async function generateMetadata({ params }: { params: Promise<{ slug: string; classId: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const room = bySlug(slug);
  /* the title never names the class: a crawler or a lower tier learns nothing */
  return { title: `${room?.title ?? "Room"} · a class — One Cocreation`, robots: { index: false, follow: false } };
}

export default async function ClassPage({ params }: { params: Promise<{ slug: string; classId: string }> }) {
  const { slug, classId } = await params;
  const room = bySlug(slug);
  if (!room || !CLASS_ID_RE.test(classId)) notFound();

  let cookieHeader: string | null = null;
  let session: ReturnType<typeof sessionsFromCookieHeader>[number] | null = null;
  let isHost = false;
  try {
    cookieHeader = (await headers()).get("cookie");
    session = sessionsFromCookieHeader(cookieHeader)[0] ?? null;
    /* Love hosts from HERE too: the same operator seat the room page and
       every /api/admin/* route checks */
    isHost = !!operatorFromCookieHeader(cookieHeader);
  } catch {
    session = null;
    isHost = false;
  }
  if (!session && !isHost) redirect(`/login?next=${encodeURIComponent(`/rooms/${slug}/classes/${classId}`)}`);
  let tier: Awaited<ReturnType<typeof tierForSubject>> = null;
  if (session) {
    try {
      tier = await tierForSubject(`${session.handle}@${session.space}`);
    } catch {
      tier = null;
    }
  }
  const door = isHost ? "open" : classGate(room.minTier, { signedIn: true, tier });

  if (door !== "open") {
    const pkg = room.minTier === "all" ? null : TIERS[room.minTier].name;
    return (
      <main className="mgmt-ground">
        <SiteHeader />
        <section className="mgmt-wrap mgmt-body kitx-class-page">
          <header className="mgmt-head">
            <p className="mgmt-eyebrow">
              <Link href={`/rooms/${slug}`}>{room.title}</Link>
            </p>
            <h1 className="mgmt-title">A class in {room.title}</h1>
          </header>
          <div className="card room-card kit-day">
            <div className="kit-card-body kit-stack">
              <p className="kit-body">{packageDoorLine(pkg)}</p>
              <div className="kit-btn-row kitx-actions">
                <Link className="kit-btn kit-btn-main kit-btn-sm" href={room.minTier === "all" ? "/packages" : `/packages/${PACKAGE_SLUG[room.minTier]}`}>
                  See the packages
                </Link>
              </div>
            </div>
          </div>
        </section>
        <SiteFooter />
      </main>
    );
  }

  const stored = await getClass(slug, classId);
  if (!stored) notFound();
  const cls = forView(stored);

  /* the room's own stage, read exactly as /rooms/[slug] reads it — the
     same helpers, the same secret call name, behind the same open door */
  const [pin, switches, liveState] = await Promise.all([getPin(slug), getSiteConfig(), getLiveState()]);
  const chatHidden = switches.rooms?.[slug]?.chat === "hidden";
  const liveRoom = liveCallRoomName(SPACE_NAME, slug);
  const callName = session ? await memberRoomName(session) : isHost ? "Host" : undefined;
  const memberShare = memberShareFor(switches.rooms, slug);
  const doorPackage = room.minTier === "all" ? null : TIERS[room.minTier].name;
  const recordingOn = recordingsEnabled();
  const roster = await rosterForRequest(room.id);
  const studioVdo = studioVdoLinks(switches.meeting.vdoRoomPrefix, switches.meeting.vdoHost);
  const safeRoster =
    roster && roster.ok
      ? {
          ...roster,
          names: Object.keys(roster.joined).map((m) => chatLabel(roster.joined[m].display_name || null, m)),
          joined: Object.fromEntries(
            Object.entries(roster.joined).map(([m, info]) => [m, { ...info, display_name: chatLabel(info.display_name || null, m) }]),
          ),
        }
      : roster;

  const nowMs = readNow();
  const roomLive = liveState.live && liveState.room === slug;
  const phase = classPagePhase(cls, nowMs, roomLive);
  const pageUrl = `${siteBase().replace(/\/+$/, "")}/rooms/${slug}/classes/${cls.id}`;
  const calendar = phase === "before" ? classIcsHref(cls, room.title, pageUrl, nowMs) : null;
  const replay =
    classPagePhase(cls, nowMs, false) === "after" ? (
      <div className="kitx-player kit-stack">
        <ClassReplay video={cls.video} title={cls.title} />
        {!cls.video && <p className="kit-text-quiet">The replay isn&apos;t up yet. Love adds it here soon after the class.</p>}
      </div>
    ) : undefined;

  return (
    <main className="mgmt-ground">
      <SiteHeader />
      <section className="mgmt-wrap mgmt-body kitx-class-page">
        <header className="mgmt-head">
          <p className="mgmt-eyebrow">
            <Link href={`/rooms/${slug}`}>{room.title}</Link>
            {cls.series ? ` · ${cls.series}` : ""}
          </p>
          <h1 className="mgmt-title">{cls.title}</h1>
          <ClassWhen className="kitx-class-page-when" ms={cls.startsAtMs} tz={cls.tz} />
        </header>
        {recordingOn && <RecordingLine slug={slug} liveRoom={liveRoom} />}
        <ClassroomView
          slug={slug}
          alias={room.id}
          title={room.title}
          kind={room.kind}
          pin={pin}
          jitsiDomain={switches.meeting.jitsiDomain}
          liveRoom={liveRoom}
          displayName={callName}
          callView={isHost ? "host" : "member"}
          recordingOn={recordingOn}
          memberShare={memberShare}
          directCallUrl={isHost ? `https://${switches.meeting.jitsiDomain}/${liveRoom}` : null}
          door="open"
          doorPackage={doorPackage}
          roster={safeRoster}
          rail={switches.meeting.rail}
          vdoHost={switches.meeting.vdoHost}
          studioRoom={studioVdo.room}
          signedIn={!!session}
          viewerTier={tier}
          chatHidden={chatHidden}
          classMode={{
            id: cls.id,
            title: cls.title,
            stageEvent: classStageEvent(cls, nowMs),
            idleStage: replay,
            classPanel: <ClassPanel cls={cls} phase={phase} roomTitle={room.title} slug={slug} calendar={calendar} />,
          }}
        />
      </section>
      <SiteFooter />
    </main>
  );
}

/* the house purity rule: Date.now() outside the component body */
function readNow(): number {
  return Date.now();
}
