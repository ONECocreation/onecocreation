import Link from "next/link";
import { attachmentIcon, classPhase, type ClassRecord } from "@/lib/class-archive-model";
import { buildIcs, icsFilename } from "@/lib/ics";
import type { StageEvent } from "./NextEventCard";

/**
 * ONE CLASS, IN ITS ROOM (block 980,0xx, lane oc-class-page-template; the
 * agreed design from #215/#217: the Heart Field room is the template for
 * every room, and a class page is that room drawn for one class).
 *
 * The page /rooms/<slug>/classes/<id> mounts the room's own ClassroomView
 * in class mode: the same header, the same Stage (video, chat, who's here,
 * the room's resources, Love's Host card for an operator). This file is the
 * class's own half, the parts only a class has:
 *  · `classStageEvent` — the "Next here" card on the dark stage before the
 *    class: its title and its day and time in the viewer's own zone;
 *  · `ClassPanel` — the class's own box under the stage. Before: what it
 *    is, Add to calendar, and anything Love already put out for it. During:
 *    the files and links she attached. After: the files and links and her
 *    notes (the replay holds the stage itself, ClassReplay).
 * Files are "anyone with the exact link can download" (pac's ruling 7), so
 * they are plain links.
 */

export type ClassPagePhase = "before" | "during" | "after";

/** The page's phase: DURING while this class's room is live (the stage
 *  plays), else the archive's own before/after. */
export function classPagePhase(cls: Pick<ClassRecord, "startsAtMs" | "durationMin" | "video">, nowMs: number, roomLive: boolean): ClassPagePhase {
  if (roomLive) return "during";
  return classPhase(cls, nowMs);
}

/** The stage's "Next here" card before the class; nothing once it is over. */
export function classStageEvent(cls: Pick<ClassRecord, "title" | "startsAtMs" | "tz" | "durationMin" | "video">, nowMs: number): StageEvent | null {
  return classPhase(cls, nowMs) === "before" ? { title: cls.title, startsAtMs: cls.startsAtMs, tz: cls.tz } : null;
}

/** Add to calendar: a one-event .ics as a data link (no new route, nothing
 *  leaves the page the door already opened). The device reminds them an
 *  hour before; the event links back to this page. */
export function classIcsHref(cls: Pick<ClassRecord, "id" | "roomSlug" | "title" | "description" | "startsAtMs" | "durationMin">, roomTitle: string, pageUrl: string, stampMs: number): { href: string; filename: string } {
  const startUtc = new Date(cls.startsAtMs).toISOString();
  const ics = buildIcs({
    uid: `class-${cls.roomSlug}-${cls.id}@onecocreation.com`,
    startUtc,
    endUtc: new Date(cls.startsAtMs + Math.max(5, cls.durationMin) * 60_000).toISOString(),
    summary: `${cls.title} · ${roomTitle}`,
    description: [cls.description, `Join on the class page: ${pageUrl}`].filter(Boolean).join("\n\n"),
    location: pageUrl,
    url: pageUrl,
    status: "CONFIRMED",
    sequence: 0,
    alarmMinutesBefore: 60,
    stampMs,
  });
  return { href: `data:text/calendar;charset=utf-8,${encodeURIComponent(ics)}`, filename: icsFilename(cls.title, startUtc) };
}

export function ClassPanel({
  cls,
  phase,
  roomTitle,
  slug,
  calendar,
}: {
  cls: ClassRecord;
  phase: ClassPagePhase;
  roomTitle: string;
  slug: string;
  calendar: { href: string; filename: string } | null;
}) {
  const files = cls.attachments ?? [];
  return (
    <div className="kitx-class-panel">
      {phase === "before" && (
        <div className="card room-card kit-day kitx-class-about">
          <div className="kit-card-body kit-stack">
            {/* the title and the when are already the page's header and the
                stage's Next here card; this box says what it is */}
            <p className="kicker">About this class</p>
            {cls.description ? <p className="kit-body">{cls.description}</p> : null}
            <p className="kit-note">It happens live on this page, on the stage above. The replay lands here afterwards.</p>
            {calendar && (
              <div className="kit-btn-row kitx-actions">
                <a className="kit-btn kit-btn-main kit-btn-sm" href={calendar.href} download={calendar.filename}>
                  Add to calendar
                </a>
              </div>
            )}
          </div>
        </div>
      )}

      {phase !== "before" && cls.description && (
        <div className="card room-card kit-day kitx-class-about">
          <div className="kit-card-body kit-stack">
            <p className="kicker">{phase === "during" ? "Live now" : "The class"}</p>
            <p className="kit-body">{cls.description}</p>
          </div>
        </div>
      )}

      {(files.length > 0 || phase !== "before") && (
        <div className="card room-card kit-day kitx-class-files" role="region" aria-label="Files and links">
          <div className="kit-card-body kit-stack">
            <h2 className="kit-h2">{phase === "before" ? "For the class" : "Files and links"}</h2>
            {files.length > 0 ? (
              <ul className="kitx-class-file-list">
                {files.map((a) => (
                  <li key={a.id}>
                    <a href={a.url} target="_blank" rel="noopener noreferrer" {...(a.kind === "file" ? { download: "" } : {})}>
                      <span aria-hidden="true">{attachmentIcon(a)}</span> {a.name}
                    </a>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="kit-text-quiet">Nothing here yet. Love adds the files and links for this class here.</p>
            )}
          </div>
        </div>
      )}

      {phase === "after" && cls.notes && (
        <div className="card room-card kit-day kitx-class-notes-card">
          <div className="kit-card-body kit-stack">
            <h2 className="kit-h2">Love&apos;s notes</h2>
            {cls.notes.split(/\n{2,}/).map((p, i) => (
              <p key={i} className="kit-body kitx-class-notes">
                {p}
              </p>
            ))}
          </div>
        </div>
      )}

      <p className="kit-note">
        <Link href={`/rooms/${slug}`}>Back to {roomTitle}</Link>
      </p>
    </div>
  );
}
