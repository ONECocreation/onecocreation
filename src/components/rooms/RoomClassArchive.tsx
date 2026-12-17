/* eslint-disable @next/next/no-img-element -- YouTube's own public poster
   frames and Love's cover (an existing house asset); plain img, the
   /replays idiom. */
import Link from "next/link";
import ClassReplay from "./ClassReplay";
import ClassWhen from "./ClassWhen";
import {
  classThumb,
  groupClassesByMonth,
  materialIcons,
  splitRoomClasses,
  DEFAULT_CLASS_TZ,
  type ClassRecord,
} from "@/lib/class-archive-model";

const LOVE_COVER = "/images/reading-love-cover.jpg";

/**
 * THE ROOM'S CLASSES (pac, 2026-12-08, the Archive ruling): a "Coming up" strip (the next three), the newest past
 * class in the big player (the /replays look: the 16:9 theater card), then
 * "Past classes" as month fold-outs ("December 2026 ▸"), each class a
 * thumbnail with its material icons (🎥 📄 🎵 🔗), series grouped.
 *
 * Round 2 (pac's marks): it lives in the room's Lesson Path tab, not
 * under the player, so the stage stays clean. The room page draws it and
 * hands it to ClassroomView as one prop (`lessonPathClasses`), shown above
 * the lesson path only while that tab is picked. FAIL CLOSED: the page reads the archive only behind door
 * "open"; any other door hands down an empty list and this draws nothing.
 */

function ClassThumb({ c, slug }: { c: ClassRecord; slug: string }) {
  const thumb = classThumb(c) ?? LOVE_COVER;
  const icons = materialIcons(c);
  return (
    <Link className="kitx-thumb" href={`/rooms/${slug}/classes/${c.id}`}>
      <span className="kitx-thumb-pic">
        <img src={thumb} alt="" width={480} height={270} loading="lazy" />
        {c.video && <span className="kitx-thumb-play keep-dark" aria-hidden="true"></span>}
      </span>
      <span className="kitx-thumb-title">{c.title}</span>
      <ClassWhen className="kit-note kitx-class-when" ms={c.startsAtMs} tz={c.tz} style="short" />
      {icons.length > 0 && (
        <span className="kitx-class-icons" aria-label={`Has: ${icons.map((i) => i.label).join(", ")}`}>
          {icons.map((i) => (
            <span key={i.label} title={i.label} aria-hidden="true">
              {i.icon}
            </span>
          ))}
        </span>
      )}
    </Link>
  );
}

export function RoomClassArchiveView({ slug, classes, nowMs }: { slug: string; classes: ClassRecord[]; nowMs: number }) {
  if (classes.length === 0) return null;
  const { newest, past, comingUp } = splitRoomClasses(classes, nowMs);
  const tz = classes[0]?.tz ?? DEFAULT_CLASS_TZ;
  const months = groupClassesByMonth(past, tz);

  return (
    <section className="kitx-classes" aria-labelledby={`classes-${slug}`}>
      <h2 className="kit-h2" id={`classes-${slug}`}>
        Classes
      </h2>

      {comingUp.length > 0 && (
        <div className="kitx-class-coming">
          <p className="kicker">Coming up</p>
          <ul className="kitx-class-strip">
            {comingUp.map((c) => (
              <li key={c.id}>
                <Link className="kitx-class-next" href={`/rooms/${slug}/classes/${c.id}`}>
                  <ClassWhen className="kitx-class-next-when" ms={c.startsAtMs} tz={c.tz} style="short" />
                  <span className="kitx-class-next-title">{c.title}</span>
                  {c.series && <span className="kit-note">{c.series}</span>}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}

      {newest && (
        <div className="card room-card kit-day kitx-theater-card kitx-class-latest">
          <div className="kit-card-body">
            <div className="kitx-player kit-stack">
              <ClassReplay video={newest.video} title={newest.title} />
              <p className="kicker">Latest class</p>
              <h3 className="kit-h2">{newest.title}</h3>
              <ClassWhen className="kit-note" ms={newest.startsAtMs} tz={newest.tz} />
              <div className="kit-btn-row kitx-actions">
                <Link className="kit-btn kit-btn-second kit-btn-sm" href={`/rooms/${slug}/classes/${newest.id}`}>
                  Files, links and notes
                </Link>
              </div>
            </div>
          </div>
        </div>
      )}

      {months.length > 0 && (
        <div className="kitx-class-past">
          <h3 className="kit-h2">Past classes</h3>
          {months.map((m) => (
            <details key={m.key} className="kitx-class-month">
              <summary>
                <span>{m.label}</span>
                <span className="kit-note">
                  {m.count} {m.count === 1 ? "class" : "classes"}
                </span>
              </summary>
              {m.groups.map((g) => (
                <div key={g.series ?? "-"} className="kitx-class-series">
                  {g.series && <p className="kicker">{g.series}</p>}
                  <ul className="kitx-thumbs kitx-thumbs-mini">
                    {g.classes.map((c) => (
                      <li key={c.id}>
                        <ClassThumb c={c} slug={slug} />
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </details>
          ))}
        </div>
      )}
    </section>
  );
}
