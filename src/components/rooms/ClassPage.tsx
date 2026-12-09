import Link from "next/link";
import ClassReplay from "./ClassReplay";
import ClassWhen from "./ClassWhen";
import { attachmentIcon, classPhase, type ClassRecord } from "@/lib/class-archive-model";

/**
 * One class, drawn (the page at /rooms/<slug>/classes/<id> renders this
 * AFTER its door opened). Before: the when (viewer's zone), the what, and
 * anything Love already put out for it. After: the replay on top, then the
 * files and links, then her notes. Files are "anyone with the exact link
 * can download" (pac's ruling 7), so they are plain links.
 */
export function ClassPageView({ cls, roomTitle, slug, nowMs }: { cls: ClassRecord; roomTitle: string; slug: string; nowMs: number }) {
  const phase = classPhase(cls, nowMs);
  const files = cls.attachments ?? [];
  return (
    <section className="mgmt-wrap mgmt-body kitx-class-page">
      <header className="mgmt-head">
        <p className="mgmt-eyebrow">
          <Link href={`/rooms/${slug}`}>{roomTitle}</Link>
          {cls.series ? ` · ${cls.series}` : ""}
        </p>
        <h1 className="mgmt-title">{cls.title}</h1>
        <ClassWhen className="kitx-class-page-when" ms={cls.startsAtMs} tz={cls.tz} />
      </header>

      {phase === "after" ? (
        <div className="card room-card kit-day kitx-theater-card">
          <div className="kit-card-body">
            <div className="kitx-player kit-stack">
              {cls.video ? (
                <ClassReplay video={cls.video} title={cls.title} />
              ) : (
                <p className="kit-text-quiet">The replay isn&apos;t up yet. Love adds it here soon after the class.</p>
              )}
              {cls.description && <p className="kit-body">{cls.description}</p>}
            </div>
          </div>
        </div>
      ) : (
        <div className="card room-card kit-day">
          <div className="kit-card-body kit-stack">
            <p className="kicker">Coming up</p>
            {cls.description ? <p className="kit-body">{cls.description}</p> : null}
            <p className="kit-note">
              It happens live in {roomTitle}. The replay lands on this page afterwards.
            </p>
            <div className="kit-btn-row kitx-actions">
              <Link className="kit-btn kit-btn-main kit-btn-sm" href={`/rooms/${slug}`}>
                Go to {roomTitle}
              </Link>
            </div>
          </div>
        </div>
      )}

      {files.length > 0 && (
        <div className="card room-card kit-day kitx-class-files">
          <div className="kit-card-body kit-stack">
            <h2 className="kit-h2">{phase === "after" ? "Files and links" : "For the class"}</h2>
            <ul className="kitx-class-file-list">
              {files.map((a) => (
                <li key={a.id}>
                  <a href={a.url} target="_blank" rel="noopener noreferrer" {...(a.kind === "file" ? { download: "" } : {})}>
                    <span aria-hidden="true">{attachmentIcon(a)}</span> {a.name}
                  </a>
                </li>
              ))}
            </ul>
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
    </section>
  );
}
