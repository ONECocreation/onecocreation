import {
  DEFAULT_READING_SCHEDULE,
  readingOccurrencesBetween,
  validateReadingDatedEvents,
  validateReadingSchedule,
  type ReadingDatedEvent,
  type ReadingSchedule,
} from "@/lib/reading-schedule";
import { HOUSEWARMING_TIME, ENCORE_TIME, QA_TIME, sameDayAt } from "@/lib/reading-day";
import { wallClockToUtc, zonedDateParts } from "@/lib/booking-time";
import { AGENDA_ROW_TITLES, readingPartHref, type ReadingPart } from "@/lib/reading-parts";
import type { CalendarDayMarks, CalendarDayMarksLookup, CalendarEventPill } from "./DayCell";

/**
 * TASK-385 — the weekly reading, painted onto a calendar cell. A pure
 * module (no React import — the fetch/hook lives in its own "use client"
 * sibling, useReadingSchedule.ts) so this file's logic is unit-testable
 * without a DOM or an effect. The one shared translation from a schedule
 * into `CalendarEventPill`s, per cell, so the real logic (unlike the
 * trivial one-line `LIVE_WEEKDAYS` Set this repo already duplicates three
 * times) is written once for the two member-facing surfaces that need it.
 */

/**
 * `schedule` → a per-cell lookup, the same shape `buildPublicMarks` and
 * `buildBookingMarks` already answer. `schedule: null` (the fetch hasn't
 * resolved yet) answers `undefined` for every cell — never a guessed mark.
 *
 * At most one occurrence per day for a weekly rule, found via
 * `readingOccurrencesBetween`'s start-within semantics over the cell's own
 * UTC-midnight-anchored day window. Never `cell.civilDate.getUTCDay() ===
 * schedule.weekday` — that naive UTC-weekday check would silently diverge
 * from the schedule's true civil day whenever the stored wall-clock time
 * sits close enough to local midnight that the schedule's zone and UTC
 * disagree on the date (Ground, reading-schedule.ts's own tz law).
 *
 * BLACKOUT, deliberate, not an oversight (Astra's plan review, block
 * 968,061): this lookup takes no override/blackout data at all. Unlike
 * `buildPublicMarks`, which skips its own live pill on a blocked,
 * non-retreat day, the reading pill is unaffected by any blackout override
 * and paints on its own schedule regardless — `on: false` is the ONLY way
 * to unpublish a reading (reading-schedule.ts's own docblock: "skipping one
 * week... cannot be expressed by this shape"); a blackout day exists for
 * BOOKING availability, an unrelated concern, and must never silently
 * borrow that meaning. A blocked, non-retreat Wednesday therefore shows
 * the reading pill (from here, which never saw the blackout) with the live
 * pill absent (from `buildPublicMarks`, which did) — two independently-
 * correct facts side by side, neither function silently deferring to the
 * other.
 */
export function readingMarksLookup(schedule: ReadingSchedule | null): CalendarDayMarksLookup {
  return (cell): CalendarDayMarks | undefined => {
    if (!schedule) return undefined;
    const dayStart = cell.civilDate.getTime();
    const [occurrence] = readingOccurrencesBetween(schedule, dayStart, dayStart + 86_400_000);
    if (!occurrence) return undefined;
    const pills: CalendarEventPill[] = [
      { id: `reading-${cell.civilKey}`, label: readingPillLabel(occurrence.startsAtMs), variant: "gold" },
    ];
    return { pills };
  };
}

/**
 * TASK-551 — the reading's occurrence on ONE civil day, read in the
 * SCHEDULE'S OWN zone (`zonedDateParts`), never a UTC-day window. A 7 PM
 * Mountain reading sits on the next UTC date; this still finds it on the
 * Mountain day it belongs to. `null` when the schedule is absent, off, or
 * has no occurrence that civil day. Love's Desk (Month, Week, Day) and
 * Home's Today line all read through this one function.
 */
export function readingOnCivilDay(
  schedule: ReadingSchedule | null,
  civilKey: string,
): { startsAtMs: number } | null {
  if (!schedule) return null;
  const anchor = Date.parse(`${civilKey}T00:00:00Z`);
  if (Number.isNaN(anchor)) return null;
  const found = readingOccurrencesBetween(schedule, anchor - 86_400_000, anchor + 2 * 86_400_000).find(
    (o) => zonedDateParts(new Date(o.startsAtMs), schedule.tz).date === civilKey,
  );
  return found ? { startsAtMs: found.startsAtMs } : null;
}

/**
 * TASK-551 — the ONE gold reading pill for Love's Desk (Month + Week).
 * Same civil-day rule as `readingOnCivilDay`. The id is `reading-<civilKey>`
 * (LovesDesk.resolvePillAction sends it to /a/site/reading).
 */
export function readingDeskMarksLookup(schedule: ReadingSchedule | null): CalendarDayMarksLookup {
  return (cell): CalendarDayMarks | undefined => {
    const occ = readingOnCivilDay(schedule, cell.civilKey);
    if (!occ) return undefined;
    return { pills: [{ id: `reading-${cell.civilKey}`, label: readingPillLabel(occ.startsAtMs), variant: "gold" }] };
  };
}

/** clock words for the reading's own row ("1:11 PM") in the viewer's zone,
 *  the same zone `readingPillLabel` prints. */
export function readingClockWords(startsAtMs: number): string {
  return new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit", hour12: true }).format(
    new Date(startsAtMs),
  );
}

/** "12:12 PM" — mirrors `readingPillLabel`'s own (unexported) time format
 *  exactly, minus its " reading" suffix: `readingDayPartsMarksLookup`
 *  below appends each part's own `AGENDA_ROW_TITLES` name instead. Same
 *  law as `readingPillLabel` — no `timeZone` passed, so this always reads
 *  the VIEWER's own browser zone (both call sites here are client
 *  components), never the schedule's `tz`. */
function partClockWords(ms: number): string {
  return new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit", hour12: true }).format(
    new Date(ms),
  );
}

/**
 * THE FOUR-PART READING DAY, painted onto ONE calendar cell (TASK-480,
 * block 968,624+ — the Admiral: "the month and week calendar in the /me
 * area doesnt show the events for today. it only shows the 12:12
 * reading, and it's not clickable"). `readingMarksLookup` above only ever
 * modeled the ONE occurrence at `schedule.time` — this sibling models all
 * FOUR clock times the reading's own day carries (`/reading`'s own
 * agenda brick, `ReadingDayBody.tsx`): the Housewarming (`HOUSEWARMING_
 * TIME`), the Reading itself (`schedule.time`), the Book Talk
 * (`ENCORE_TIME`), and the Q&A with Love (`QA_TIME`) — the exact same
 * `sameDayAt` derivation `ReadingDay.tsx`/`/reading/page.tsx` already use,
 * never a fifth re-implementation of "same civil day, different wall
 * clock." Titles come from `AGENDA_ROW_TITLES` (reading-parts.ts) — never
 * a re-typed literal.
 *
 * EVERY PILL IS A REAL LINK: `href` is `readingPartHref(part)` —
 * `/reading?part=N#stage` — which `/reading/page.tsx` reads
 * (`parseReadingPart`) to select that same part on arrival. `DayCell`
 * renders a pill carrying `href` as an `<a>` (never a synthetic `onClick`
 * span) whenever the consumer hasn't wired `onSelectPill` of its own —
 * `MemberCalendar.tsx`'s shape, exactly.
 *
 * THE UTC-DAY TRAP (house note, calendar-view.ts's own honesty stance:
 * "the BFT calendar's cells are UTC days... evening Mountain events land
 * on the next day's cell") — `readingMarksLookup`'s own window check
 * above (`[cell.civilDate, +86_400_000)`, a UTC day) is exactly that
 * trap; it happens to miss it today only because none of the four times
 * cross UTC midnight in `America/Denver`. This function never repeats
 * that shape: it asks `readingOccurrencesBetween` for every occurrence in
 * a wide net around the cell (roughly 1 civil day either side, nowhere near the
 * 366-day cap), then keeps only the one whose OWN civil day — read back
 * through `zonedDateParts` IN THE SCHEDULE'S OWN ZONE — matches this
 * cell's `civilKey`. A 7 PM Mountain occurrence's UTC instant can fall on
 * the next UTC calendar date; `zonedDateParts` still reads it back as the
 * Mountain day it belongs to, so it lands on the right cell regardless.
 *
 * TASK-499 (block 969,306+): the optional `housewarmingOn` flag (default
 * true) drops the part-1 pill when the /a/site/reading Housewarming
 * switch is off — the calendar never links into a hidden part.
 */
export function readingDayPartsMarksLookup(
  schedule: ReadingSchedule | null,
  housewarmingOn = true,
  /* TASK-614: the Book Talk and Q&A switches, the same flag shape */
  bookTalkOn = true,
  qaOn = true,
): CalendarDayMarksLookup {
  return (cell): CalendarDayMarks | undefined => {
    if (!schedule) return undefined;
    const netFrom = cell.civilDate.getTime() - 86_400_000;
    const netTo = cell.civilDate.getTime() + 2 * 86_400_000;
    const occurrence = readingOccurrencesBetween(schedule, netFrom, netTo).find(
      (o) => zonedDateParts(new Date(o.startsAtMs), schedule.tz).date === cell.civilKey,
    );
    if (!occurrence) return undefined;

    /* TASK-499: `housewarmingOn === false` (the /a/site/reading switch)
       drops the part-1 pill entirely — the member calendar never paints
       a link into a part that does not exist this week. Default true:
       every existing caller keeps today's four pills. */
    const parts: { part: ReadingPart; ms: number }[] = [
      ...(housewarmingOn
        ? [{ part: 1 as ReadingPart, ms: sameDayAt(occurrence.startsAtMs, schedule.tz, HOUSEWARMING_TIME) }]
        : []),
      { part: 2, ms: occurrence.startsAtMs },
      ...(bookTalkOn
        ? [{ part: 3 as ReadingPart, ms: sameDayAt(occurrence.startsAtMs, schedule.tz, ENCORE_TIME) }]
        : []),
      ...(qaOn ? [{ part: 4 as ReadingPart, ms: sameDayAt(occurrence.startsAtMs, schedule.tz, QA_TIME) }] : []),
    ];

    const pills: CalendarEventPill[] = parts.map(({ part, ms }) => ({
      id: `reading-${cell.civilKey}-part${part}`,
      label: `${partClockWords(ms)} · ${AGENDA_ROW_TITLES[part]}`,
      variant: "gold",
      href: readingPartHref(part),
    }));
    return { pills };
  };
}

/**
 * The mark's words (Named decision C): the start time in the VIEWER's own
 * zone, 12-hour with an explicit am/pm marker — the way this same surface
 * already prints a member's booking times (`MemberCalendar.tsx`,
 * `toLocaleString(undefined, { ... hour: "numeric", minute: "2-digit" })`)
 * and the way `SlotPicker.tsx` prints slots — but with `hour12: true`
 * stated explicitly rather than left to the locale's own default:
 * `Intl.DateTimeFormat` with only `hour: "numeric"` does not guarantee an
 * am/pm period at all (several locales, `en-GB` among them, default to
 * 24-hour with that option alone).
 *
 * Production always calls this with `locale` omitted (the browser's own —
 * never the schedule's `tz`-implied locale, never a hardcoded `"en-US"`),
 * e.g. `1:11 PM reading` for a Mountain viewer, `3:11 PM reading` for one
 * in New York. `locale` is exposed only so the `hour12` guarantee is
 * testable independent of the viewer's real locale. The pill only ever
 * renders client-side after the fetch, so the browser's own zone is
 * already the right one — no hydration mismatch.
 */
export function readingPillLabel(startsAtMs: number, locale?: string): string {
  const time = new Intl.DateTimeFormat(locale, { hour: "numeric", minute: "2-digit", hour12: true }).format(
    new Date(startsAtMs),
  );
  return `${time} reading`;
}

/**
 * Unions any number of per-cell lookups for the same cell — `blackout`/
 * `multiDay` OR together, `pills` concatenated IN ARGUMENT ORDER,
 * `undefined` when every lookup answers `undefined`. This is what lets
 * both member-facing surfaces add the reading mark without editing
 * `buildPublicMarks` or `buildBookingMarks` at all.
 *
 * THE CONCATENATION ORDER IS LOAD-BEARING, NOT INCIDENTAL (RULED, Astra's
 * plan review, block 968,061): `DayCell.tsx` caps the DISPLAYED pills at
 * two, folding the rest into an honest "+N more" with no click-through to
 * reveal them today — a pill appended AFTER two others already on a busy
 * day would silently vanish into "+1 more" with no way for a member to
 * ever see it. This function's own contract is therefore: earlier
 * arguments' pills are shown first. Each call site orders its own
 * arguments accordingly; `mergeDayMarks` itself stays a plain,
 * order-preserving concatenation, never a priority sort — the ordering
 * decision belongs to the caller, who knows which of its own pills can
 * most afford to be truncated.
 */
export function mergeDayMarks(...lookups: CalendarDayMarksLookup[]): CalendarDayMarksLookup {
  return (cell): CalendarDayMarks | undefined => {
    let blackout = false;
    let multiDay = false;
    let sawAny = false;
    const pills: CalendarEventPill[] = [];
    const dots: NonNullable<CalendarDayMarks["dots"]> = [];
    for (const lookup of lookups) {
      const marks = lookup(cell);
      if (!marks) continue;
      sawAny = true;
      if (marks.blackout) blackout = true;
      if (marks.multiDay) multiDay = true;
      if (marks.pills) pills.push(...marks.pills);
      if (marks.dots) dots.push(...marks.dots);
    }
    if (!sawAny) return undefined;
    const result: CalendarDayMarks = {};
    if (blackout) result.blackout = true;
    if (multiDay) result.multiDay = true;
    if (pills.length > 0) result.pills = pills;
    if (dots.length > 0) result.dots = dots;
    return result;
  };
}

/**
 * The hook's decision logic, separated from its I/O so it's unit-testable
 * without a fetch mock (RULED, Astra's plan review, block 968,061). Five
 * distinct outcomes:
 *  1. a non-2xx `status` → `null`;
 *  2. a 2xx status but `body.ok !== true` → `null`;
 *  3. `body.config.reading === undefined` (never saved) → `DEFAULT_READING_SCHEDULE`
 *     — the operator page's own contract, absent means the built-in default
 *     publishes;
 *  4. `body.config.reading` present but failing `validateReadingSchedule` →
 *     `null`, NEVER the default — a malformed saved object must read as
 *     honest absence (no mark), not quietly repaint as if Love had never
 *     touched it (an earlier version of this brief folded this outcome
 *     into the default instead of `null`; Astra's review caught that a bad
 *     save and an untouched default would then be indistinguishable, which
 *     they must never be);
 *  5. a valid `reading` present → that schedule itself.
 */
export function normalizeReadingResponse(status: number, body: unknown): ReadingSchedule | null {
  if (status < 200 || status >= 300) return null;
  if (!body || typeof body !== "object") return null;
  const o = body as Record<string, unknown>;
  if (o.ok !== true) return null;
  const config = o.config;
  if (!config || typeof config !== "object") return null;
  const raw = (config as Record<string, unknown>).reading;
  if (raw === undefined) return DEFAULT_READING_SCHEDULE;
  const checked = validateReadingSchedule(raw);
  return checked.ok ? checked.value : null;
}


/**
 * TASK-616 (K176, Love's mail #86) - the one-off dated events, painted
 * onto the same calendar cells as the weekly parts. The stored `date` IS
 * the event's civil day (written in the schedule's own zone), so the cell
 * match is a plain civilKey compare - the same honesty stance
 * `buildBookingMarks` keeps with its `startUtc.slice(0,10)`: every event
 * the site publishes today sits in the afternoon, where a Denver civil
 * day and a UTC-anchored cell agree; a near-midnight event would be the
 * edge to revisit, not a case to invent now.
 *
 * EVERY PILL IS A REAL LINK, the readingDayPartsMarksLookup law: the
 * event's own button href when it carries one (/contact for the Q&A
 * questions, /packages/weekly-intuitive for the membership opening),
 * else /reading - the page whose "Coming up" card tells the same dates.
 * The clock reads in the VIEWER's own zone (readingClockWords), the same
 * law as every other pill on these surfaces; a whole-day note carries no
 * clock at all.
 */
export function datedEventsMarksLookup(
  events: ReadingDatedEvent[] | null,
  tz: string,
): CalendarDayMarksLookup {
  return (cell): CalendarDayMarks | undefined => {
    if (!events || events.length === 0) return undefined;
    const pills: CalendarEventPill[] = [];
    events.forEach((e, i) => {
      if (e.date !== cell.civilKey) return;
      let clock: string | null = null;
      if (e.time) {
        const [y, m, d] = e.date.split("-").map(Number);
        const [hh, mm] = e.time.split(":").map(Number);
        const ms = wallClockToUtc(y, m, d, hh, mm, tz).getTime();
        if (!Number.isNaN(ms)) clock = readingClockWords(ms);
      }
      pills.push({
        id: `reading-event-${e.date}-${e.time ?? "day"}-${i}`,
        label: clock ? `${clock} · ${e.title}` : e.title,
        variant: "gold",
        href: e.action?.href ?? "/reading",
      });
    });
    return pills.length > 0 ? { pills } : undefined;
  };
}

/**
 * TASK-616 - the dated events list from the same public GET, the
 * normalizeReadingResponse sibling. EVERY failure mode (non-2xx, non-ok
 * body, absent key, malformed list) reads as NO events - never an
 * invented date; the calendar is not the place to report a hiccup.
 */
export function normalizeReadingEventsResponse(status: number, body: unknown): ReadingDatedEvent[] {
  if (status < 200 || status >= 300) return [];
  if (!body || typeof body !== "object") return [];
  const o = body as Record<string, unknown>;
  if (o.ok !== true) return [];
  const config = o.config;
  if (!config || typeof config !== "object") return [];
  const checked = validateReadingDatedEvents((config as Record<string, unknown>).readingEvents ?? []);
  return checked.ok ? checked.value : [];
}

/**
 * TASK-499 (block 969,306+) — the Housewarming switch's half of the same
 * public GET, the `normalizeReadingResponse` sibling. Deliberately the
 * OPPOSITE default: every failure mode (non-2xx, non-ok body, absent or
 * malformed `config.housewarming`) reads ON (true). A calendar that fails
 * to learn the switch must never hide a part that exists; only an
 * explicit saved `false` drops the part-1 pill.
 */
export function normalizeHousewarmingResponse(status: number, body: unknown): boolean {
  return normalizeSwitchResponse(status, body, "housewarming");
}

/**
 * TASK-614 - the same read for any of the three part switches
 * (`housewarming`, `bookTalk`, `qa`): every failure mode reads ON.
 */
export function normalizeSwitchResponse(
  status: number,
  body: unknown,
  key: "housewarming" | "bookTalk" | "qa",
): boolean {
  if (status < 200 || status >= 300) return true;
  if (!body || typeof body !== "object") return true;
  const o = body as Record<string, unknown>;
  if (o.ok !== true) return true;
  const config = o.config;
  if (!config || typeof config !== "object") return true;
  const raw = (config as Record<string, unknown>)[key];
  return raw !== false;
}
