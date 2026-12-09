import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { headers } from "next/headers";
import SiteHeader from "@/components/SiteHeader";
import SiteFooter from "@/components/SiteFooter";
import { ClassPageView } from "@/components/rooms/ClassPage";
import { ROOMS } from "@/lib/matrix-rooms";
import { sessionsFromCookieHeader } from "@/lib/member-auth";
import { tierForSubject } from "@/lib/member-tier";
import { TIERS } from "@/lib/entitlement";
import { forView, getClass } from "@/lib/class-archive";
import { classGate, CLASS_ID_RE } from "@/lib/class-archive-model";
import { packageDoorLine } from "@/lib/room-access";

export const dynamic = "force-dynamic";

/**
 * /rooms/<slug>/classes/<id> — ONE CLASS'S OWN PAGE, which becomes its
 * archive (pac, 2026-12-08). Before the class: when (in the viewer's own
 * zone) and what. After: the replay, the files and links, Love's notes.
 *
 * THE DOOR IS THE ROOM'S DOOR (room-access.ts's roomGate, through
 * classGate): the tier cascade, Evening Star ⊃ Observer ⊃ Weekly
 * Intuitive ⊃ Heart Field. Signed out → the sign-in door with ?next= back
 * here (the proxy does it first; this page does it again for a forged
 * cookie). A lower tier sees the package words and NOTHING of the class,
 * not even its title. A hidden room, an unknown room or class → 404.
 * Any throw in the session read is "signed out" (fail closed).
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

  let session: ReturnType<typeof sessionsFromCookieHeader>[number] | null = null;
  try {
    session = sessionsFromCookieHeader((await headers()).get("cookie"))[0] ?? null;
  } catch {
    session = null;
  }
  if (!session) redirect(`/login?next=${encodeURIComponent(`/rooms/${slug}/classes/${classId}`)}`);
  let tier: Awaited<ReturnType<typeof tierForSubject>> = null;
  try {
    tier = await tierForSubject(`${session.handle}@${session.space}`);
  } catch {
    tier = null;
  }
  const door = classGate(room.minTier, { signedIn: true, tier });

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

  const cls = await getClass(slug, classId);
  if (!cls) notFound();

  return (
    <main className="mgmt-ground">
      <SiteHeader />
      <ClassPageView cls={forView(cls)} roomTitle={room.title} slug={slug} nowMs={readNow()} />
      <SiteFooter />
    </main>
  );
}

/* the house purity rule: Date.now() outside the component body */
function readNow(): number {
  return Date.now();
}
