"use client";

import { useSyncExternalStore } from "react";

/**
 * THE STAGE WHEN NOBODY IS LIVE (Heart Field phase 1, item 7). Replaces the
 * dark box's one grey line with a card that says what comes next: what it
 * is, the day and the time in the VIEWER's own time zone, and how joining
 * will feel (muted on arrival, camera your choice).
 *
 * First paint (server and the first client render) uses the event's own
 * zone, so hydration never disagrees; right after mount the clock switches
 * to the viewer's zone (the ReadingNotice idiom). With no event on the
 * calendar it keeps the room's honest "dark until live" line.
 *
 * Phase 2 (scheduling) feeds `event` from the room's own calendar; today
 * the Heart Field passes the weekly reading.
 */
export interface StageEvent {
  title: string;
  startsAtMs: number;
  /** the zone the event was written in (first paint) */
  tz: string;
}

export function eventWhen(startsAtMs: number, tz: string): { day: string; clock: string; zone: string } {
  const at = new Date(startsAtMs);
  const day = new Intl.DateTimeFormat("en-US", { timeZone: tz, weekday: "long", month: "long", day: "numeric" }).format(at);
  const clock = new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit" }).format(at);
  const zone =
    new Intl.DateTimeFormat("en-US", { timeZone: tz, timeZoneName: "short" })
      .formatToParts(at)
      .find((p) => p.type === "timeZoneName")?.value ?? tz;
  return { day, clock, zone };
}

const noSubscribe = () => () => {};
function viewerZone(): string | null {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    return null;
  }
}

export default function NextEventCard({
  event,
  stageWord,
}: {
  event: StageEvent | null;
  stageWord: string;
}) {
  /* the viewer's zone: null on the server and during hydration (the
     event's own zone paints), the browser's own right after */
  const tz = useSyncExternalStore(noSubscribe, viewerZone, () => null);

  if (!event) {
    return (
      <div className="cl-next-event cl-next-event--none">
        <p className="cl-next-event__eyebrow">Nothing on the calendar yet</p>
        <p className="cl-next-event__line">
          {stageWord} is dark until this room goes live — the door lights right here when it does.
        </p>
      </div>
    );
  }

  const when = eventWhen(event.startsAtMs, tz ?? event.tz);
  return (
    <div className="cl-next-event">
      <p className="cl-next-event__eyebrow">Next here</p>
      <p className="cl-next-event__title">{event.title}</p>
      <p className="cl-next-event__when">
        <time dateTime={new Date(event.startsAtMs).toISOString()}>
          {when.day} · {when.clock} {when.zone}
        </time>
      </p>
      <p className="cl-next-event__line">
        {stageWord} lights right here when Love opens it. You join muted, and you choose whether your camera comes on.
      </p>
    </div>
  );
}
