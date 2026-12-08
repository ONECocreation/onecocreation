"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import {
  BftMonthGrid,
  WeekRibbon,
  CalendarOptions,
  bftMonthGrid,
  bftToday,
  type CalendarEventPill,
  type CalendarDayMarks,
  type CalendarDayMarksLookup,
} from "@/components/calendar";
import { useBookTalkQaOn, useHousewarmingOn, useReadingDatedEvents, useReadingSchedule } from "@/components/calendar/useReadingSchedule";
import { datedEventsMarksLookup, readingDayPartsMarksLookup, mergeDayMarks } from "@/components/calendar/reading-marks";

/** TASK-480 — the calendar shows all FOUR reading-day parts (see
 *  readingDayPartsMarksLookup) plus this member's own bookings; that can
 *  outgrow T-319's default 2-pill cap on the reading's own day, so this
 *  surface asks DayCell for more room before it ever folds anything into
 *  "+N more" — 4 reading parts plus headroom for 2 of the member's own
 *  bookings landing the same day. */
const MEMBER_CALENDAR_MAX_PILLS = 6;

interface MemberBooking {
  bookingId: string;
  title: string;
  startUtc: string;
  endUtc: string;
  state: string;
  meetingUrl: string | null;
  location: { address: string | null; geo: string | null; area: string | null } | null;
}

const MONTH_WORDS = [
  "One", "Two", "Three", "Four", "Five", "Six", "Seven",
  "Eight", "Nine", "Ten", "Eleven", "Twelve", "Thirteen",
] as const;
const pad4 = (n: number) => String(n).padStart(4, "0");

/**
 * TASK-211 (0018.06.23 a₿, Love's call #9/#18): "My sessions" → "Calendar" —
 * week view leads (the DEFAULT), a week/month toggle sits beside it, and
 * your booked sessions ride the grid as gold pills, keyed by their own
 * civil day. #9 (01:34:18): the member's month view squares were wrong —
 * the fix is to REUSE the community calendar's own grid component
 * (BftMonthGrid/WeekRibbon, src/components/calendar — the same atoms
 * CircleView and Love's Desk ride), never rebuild one. Pure + exported for
 * tests/member-calendar.test.ts (the house pins the model, not the render).
 */
export function buildBookingMarks(bookings: MemberBooking[] | null): CalendarDayMarksLookup {
  return (cell): CalendarDayMarks | undefined => {
    const hits = (bookings ?? []).filter((b) => b.startUtc.slice(0, 10) === cell.civilKey);
    if (hits.length === 0) return undefined;
    const pills: CalendarEventPill[] = hits
      .slice(0, 3)
      /* TASK-480 — every pill is clickable: a booking's own receipt page
         already exists (`/book/receipt/[id]`, the exact address the
         session list below and the receipt email both link); the pill
         reuses it rather than inventing a second door. */
      .map((b) => ({ id: b.bookingId, label: b.title, variant: "gold", href: `/book/receipt/${b.bookingId}` }));
    return { pills };
  };
}

/** The class archive (2026-12-08): a past class the member can open, as
 *  /api/member/classes answers it (that route already applied the room's
 *  door, the tier cascade). */
export interface MemberClassDot {
  id: string;
  roomSlug: string;
  title: string;
  startsAtMs: number;
  href: string;
}

/** The viewer's own calendar day for an instant: "YYYY-MM-DD". */
function localDayKey(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Past classes become a dot on their day (the viewer's day), each a door
 *  to the class page. Pure + exported for tests. */
export function buildClassDots(classes: MemberClassDot[] | null, dayKey: (ms: number) => string = localDayKey): CalendarDayMarksLookup {
  const byDay = new Map<string, MemberClassDot[]>();
  for (const c of classes ?? []) {
    const k = dayKey(c.startsAtMs);
    byDay.set(k, [...(byDay.get(k) ?? []), c]);
  }
  return (cell): CalendarDayMarks | undefined => {
    const hits = byDay.get(cell.civilKey);
    if (!hits?.length) return undefined;
    return { dots: hits.map((c) => ({ id: `${c.roomSlug}/${c.id}`, label: c.title, href: c.href })) };
  };
}

/** The member's sessions, soonest first — each with its doors: join the
 *  meeting, copy the studio's location, message Love, cancel/reschedule.
 *  The calendar leads now; this list stays underneath for the per-session
 *  actions the grid has no room for. */
export default function MemberCalendar() {
  const [bookings, setBookings] = useState<MemberBooking[] | null>(null);
  const [classDots, setClassDots] = useState<MemberClassDot[] | null>(null);
  const [contactEmail, setContactEmail] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  /* "now" as of the visit (initializer — the one render-adjacent place
     Date.now() may run); only read once bookings land client-side */
  const [nowMs] = useState(() => Date.now());
  const [view, setView] = useState<"week" | "month">("week"); // week is the DEFAULT (#18)
  /* TASK-385 — the weekly reading joins /me/calendar, via the ONE shared
     fetch (Named decision B). No fetch code lives in this file. */
  const readingSchedule = useReadingSchedule();
  /* TASK-499 — the Housewarming switch, the same public GET through the
     sibling hook; false drops the part-1 pill below. */
  const housewarmingOn = useHousewarmingOn();
  /* TASK-614 - the Book Talk and Q&A switches, same public GET */
  const { bookTalkOn, qaOn } = useBookTalkQaOn();
  /* TASK-616 - the one-off dated events ("Coming up"), same public GET */
  const datedEvents = useReadingDatedEvents();

  const today = useMemo(() => bftToday(nowMs), [nowMs]);
  const [bftYear, setBftYear] = useState(today.year);
  const [bftMonth, setBftMonth] = useState(today.month);
  const weekOfMonth = Math.ceil(today.day / 7);

  useEffect(() => {
    fetch("/api/member/bookings")
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { ok?: boolean; bookings?: MemberBooking[]; contactEmail?: string | null } | null) => {
        setBookings(d?.bookings ?? []);
        setContactEmail(d?.contactEmail ?? null);
      })
      .catch(() => setBookings([]));
    /* the class archive's dots: past classes in rooms this member can open */
    fetch("/api/member/classes", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { classes?: MemberClassDot[] } | null) => setClassDots(d?.classes ?? []))
      .catch(() => setClassDots([]));
  }, []);

  /* TASK-385, Astra's plan review, block 968,061 — order is LOAD-BEARING
     here (unlike CircleView's merge): buildBookingMarks alone can already
     return up to 3 pills for a busy day. The reading's own pills go
     FIRST so they always survive DayCell's display cap first, even on a
     day already busy with two or more of the member's own bookings.
     buildBookingMarks itself is untouched.
     TASK-480 — readingMarksLookup (one pill, the reading alone) is
     replaced by readingDayPartsMarksLookup (all FOUR reading-day parts,
     each its own clickable pill) — MEMBER_CALENDAR_MAX_PILLS (below,
     passed to both grid mounts) is what keeps all four from folding into
     "+N more" the moment a booking rides the same day.
     TASK-499 — `housewarmingOn` (default true in the hook until the
     fetch says otherwise) drops the part-1 pill in a no-Housewarming
     week. */
  const marks = useMemo(
    () => mergeDayMarks(
      readingDayPartsMarksLookup(readingSchedule, housewarmingOn, bookTalkOn, qaOn),
      /* TASK-616 - the dated events ride right after the weekly parts
         (reading family first, bookings last), the schedule's own zone
         (falling back to Denver while the schedule fetch is unresolved -
         the events' own dates are the match, only the pill clock waits). */
      datedEventsMarksLookup(datedEvents, readingSchedule?.tz ?? "America/Denver"),
      buildBookingMarks(bookings),
      buildClassDots(classDots),
    ),
    [bookings, readingSchedule, housewarmingOn, bookTalkOn, qaOn, datedEvents, classDots],
  );

  function stepMonth(dir: -1 | 1) {
    let m = bftMonth + dir;
    let y = bftYear;
    if (m < 1) { m = 13; y -= 1; }
    if (m > 13) { m = 1; y += 1; }
    setBftMonth(m);
    setBftYear(y);
  }

  const grid = useMemo(() => bftMonthGrid(bftYear, bftMonth), [bftYear, bftMonth]);
  const firstCell = grid.cells[0];
  const lastCell = grid.cells[grid.cells.length - 1];
  const civilRangeLabel = firstCell && lastCell
    ? `${firstCell.civilMonthAbbr} ${firstCell.civilDayNum} – ${lastCell.civilMonthAbbr} ${lastCell.civilDayNum}`
    : "";
  const header = `Month ${MONTH_WORDS[bftMonth - 1]}, ${pad4(bftYear)} a₿ · civil ≈ ${civilRangeLabel}`;

  async function copyLocation(b: MemberBooking) {
    const parts = [
      b.location?.address,
      b.location?.geo,
      !b.location?.address && b.location?.area
        ? `your area: ${b.location.area} — Love confirms the exact spot`
        : null,
    ].filter(Boolean);
    if (parts.length === 0) return;
    try {
      await navigator.clipboard.writeText(parts.join("\n"));
      setCopied(b.bookingId);
      setTimeout(() => setCopied(null), 2200);
    } catch {
      /* clipboard blocked — the receipt still carries the details */
    }
  }

  function messageHref(b: MemberBooking, kind: "hello" | "change"): string {
    const when = new Date(b.startUtc).toLocaleString(undefined, {
      weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
    });
    if (!contactEmail) return "/contact";
    const subject =
      kind === "change"
        ? `Cancel / reschedule — ${b.title}, ${when} (${b.bookingId.slice(0, 8)})`
        : `About my session — ${b.title}, ${when}`;
    return `mailto:${contactEmail}?subject=${encodeURIComponent(subject)}`;
  }

  return (
    <div>
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 14, flexWrap: "wrap" }}>
        <button type="button" className={`btn btn-sm btn-ghost${view === "week" ? " btn-on" : ""}`} aria-pressed={view === "week"} onClick={() => setView("week")}>Week</button>
        <button type="button" className={`btn btn-sm btn-ghost${view === "month" ? " btn-on" : ""}`} aria-pressed={view === "month"} onClick={() => setView("month")}>Month</button>
        <CalendarOptions />
      </div>

      {view === "week" ? (
        <WeekRibbon
          bftYear={today.year}
          bftMonth={today.month}
          weekOfMonth={weekOfMonth}
          marks={marks}
          maxPills={MEMBER_CALENDAR_MAX_PILLS}
          className="cal-fit"
        />
      ) : (
        <>
          <div style={{ display: "flex", alignItems: "center", gap: 10, margin: "0 0 10px", flexWrap: "wrap" }}>
            <button type="button" className="btn-round" aria-label="previous month" onClick={() => stepMonth(-1)}>‹</button>
            <p style={{ flex: 1, minWidth: 160, margin: 0, fontSize: ".82rem", color: "var(--ink-body)" }}>{header}</p>
            <button type="button" className="btn-round" aria-label="next month" onClick={() => stepMonth(1)}>›</button>
          </div>
          <BftMonthGrid bftYear={bftYear} bftMonth={bftMonth} marks={marks} maxPills={MEMBER_CALENDAR_MAX_PILLS} className="cal-fit" />
        </>
      )}

      <h3 style={{ fontFamily: "var(--font-h3)", fontWeight: 400, fontSize: "1.02rem", margin: "26px 0 12px", color: "var(--ink-strong)" }}>
        Your sessions
      </h3>

      {bookings === null ? (
        <p style={{ color: "var(--muted)" }}>reading…</p>
      ) : bookings.length === 0 ? (
        <div>
          <p style={{ color: "var(--muted)" }}>No sessions on your calendar yet.</p>
          <Link className="btn" href="/book" style={{ marginTop: 10, display: "inline-block" }}>
            Book a session
          </Link>
        </div>
      ) : (
        <ul style={{ listStyle: "none", padding: 0 }}>
          {bookings.map((b) => {
            const start = new Date(b.startUtc);
            const past = start.getTime() < nowMs;
            const hasLocation = !!(b.location && (b.location.address || b.location.geo || b.location.area));
            return (
              <li
                key={b.bookingId}
                style={{
                  padding: "16px 20px",
                  borderRadius: 16,
                  /* house glass, not paper — the white cards washed out on the dark ground */
                  border: "1px solid var(--glass-edge)",
                  background: "var(--glass)",
                  backdropFilter: "blur(8px)",
                  marginBottom: 12,
                  opacity: past ? 0.7 : 1,
                }}
              >
                <b style={{ fontFamily: "var(--font-h3)", fontWeight: 400, fontSize: "1.05rem", color: "var(--ink-strong)" }}>{b.title}</b>
                <div style={{ color: "var(--muted)", fontSize: ".9rem", marginTop: 4 }}>
                  {start.toLocaleString(undefined, {
                    weekday: "long",
                    month: "long",
                    day: "numeric",
                    hour: "numeric",
                    minute: "2-digit",
                  })}{" "}
                  · {b.state}
                </div>
                <div style={{ display: "flex", gap: 12, marginTop: 8, flexWrap: "wrap" }}>
                  {b.meetingUrl && (
                    <a className="btn btn-sm" href={b.meetingUrl} target="_blank" rel="noreferrer">
                      Join the meeting
                    </a>
                  )}
                  {hasLocation && (
                    <button className={`btn btn-sm btn-ghost${copied === b.bookingId ? " btn-on" : ""}`} onClick={() => copyLocation(b)}>
                      {copied === b.bookingId ? "Copied ✓" : "📍 Location"}
                    </button>
                  )}
                  {!past && (
                    <>
                      <a className="btn btn-ghost btn-sm" href={messageHref(b, "hello")}>
                        Message Love
                      </a>
                      <Link className="btn btn-ghost btn-sm" href={`/book/receipt/${b.bookingId}#manage`}>
                        Cancel · Reschedule
                      </Link>
                    </>
                  )}
                  <Link className="btn btn-ghost btn-sm" href={`/book/receipt/${b.bookingId}`}>
                    Receipt & calendar file
                  </Link>
                </div>
                {hasLocation && !b.location?.address && (
                  <p style={{ color: "var(--muted)", fontSize: ".78rem", marginTop: 6 }}>
                    the studio travels — Love confirms the exact spot in your area before the day.
                  </p>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
