import Link from "next/link";
import { SignUpSheetTrigger } from "@/components/reading/SignMeUpSheet";
import { Fragment } from "react";
import { clockWords, dayWords } from "@/lib/reading-day";
import { wallClockToUtc } from "@/lib/booking-time";
import type { UpcomingDatedEvent } from "@/lib/reading-schedule";
import type { EncoreFloorDoor, QaDoor } from "@/lib/reading-day-doors";
import ReadingDayUnlockButton from "./ReadingDayUnlockButton";
import ReadingPartSelectLink from "./ReadingPartSelectLink";
import ReadingDayOpenNotice from "./ReadingDayOpenNotice";
import { QA_QUESTIONS_PATH, ASK_A_QUESTION } from "@/lib/qa-ask";

/**
 * THE READING DAY BRICK (TASK-467, block 968,561; TASK-469, block
 * 968,567) — Love, the call with her, Thu 2026-09-24
 * (walk-968482/walk.txt, 42:41–45:03): "just put this whole room brick
 * right in the other on the weekly reading page … with three buttons of
 * the times … the reading, then the second stage, then the q&a." Drawn
 * in the Heart Field room brick's own shell — the exact `card room-card`
 * classes `PackageRoomsCard.tsx` pins verbatim — holding FOUR rows
 * instead of one package's rooms-list-plus-one-door: the
 * `kit-rows`/`kit-rows-end` grid `Stage1Card.tsx`/`Stage2Details.tsx`
 * already use elsewhere on this same page (one row, one control, on the
 * row's own right edge — the /a uniformity law's own shape, reused here
 * on the public side).
 *
 * TASK-469 (block 968,567): Love, passed on by the Admiral: "will you
 * make a 12:12 button that is linked straight to the stage where
 * everyone gets to see everyone? I wanna have housewarming with
 * introductions and movement before the reading." The Admiral: "yes lets
 * cut the 12:12 room." This adds only a new FIRST row, free, no lock, the
 * exact two buttons the Reading row already carries.
 *
 * TASK-471 (block 968,624) — Stage 1 becomes TWO-WAY and lives ON
 * /reading (ReadingStage.tsx mounts the room in place); the ONLY door for
 * a signed-in visitor is the stage section on THIS SAME PAGE (`#stage`),
 * never `/rooms/heart-field` — that door is retired from both of these
 * rows. A signed-out visitor still meets the sign-up anchor, unchanged.
 *
 * TASK-473 (block 968,624, the Admiral's flow ruling) — "the agenda rows'
 * buttons ARE the time buttons": every row's own control now picks that
 * part for the top screen (`ReadingPartSelectLink`, an in-page `#stage`
 * anchor that also flips the shared selection — no page change), never a
 * Link to `/reading/playground` or to the Q&A's room directly. Row 3's
 * title drops "the Encore in the Playground" for the neutral "The book
 * talk" (no "Encore"/"Playground" word survives anywhere on /reading);
 * its internal ids (`encoreFloor`, `encoreEntitled`, `ENCORE_TIME`) are
 * UNCHANGED — only visible copy moved. One quiet line above the rows
 * (`ReadingDayOpenNotice`) names whichever door just opened elsewhere —
 * "one control per row" stays true; the notice is not a second control.
 *
 * PURE presentation over already-derived props — no fetch, no
 * `Date.now()`, renderToStaticMarkup-testable for every state
 * (`tests/reading-day-467.test.ts`, `tests/housewarming-469.test.ts`).
 * `ReadingDay.tsx` (the async server wrapper) is the only caller and the
 * only place that reads the session, the schedule, and the live
 * store/entitlement sources.
 *
 * TASK-499 (block 969,306+): `housewarmingStartsAtMs` is nullable — the
 * server wrapper reads null when the Housewarming switch is off, and Row
 * 1 simply does not render (the first row is The Reading). The same
 * null forces the open notice's part-1 flag closed below, so a
 * hand-opened housewarming door can never surface a "Pick it below"
 * into a hidden part. Every existing caller passing a number is
 * unchanged.
 */

export interface ReadingDayBodyProps {
  /** the reading schedule's own IANA zone — every clock word below reads
   *  through it, never a second zone */
  tz: string;
  /** TASK-499: null when the Housewarming switch is off — Row 1 does not
   *  render then, and the open notice's part-1 flag is forced closed */
  housewarmingStartsAtMs: number | null;
  readingStartsAtMs: number;
  /** TASK-614: null when the Book Talk switch is off - Row 3 does not render */
  encoreStartsAtMs: number | null;
  /** TASK-614: null when the Q&A switch is off - Row 4 does not render */
  qaStartsAtMs: number | null;
  /** rows 1 and 2 only — rows 3/4 gate on entitlement alone (the cart
   *  itself meets a signed-out visitor with its own sign-in gate, spec's
   *  words) */
  signedIn: boolean;
  encoreEntitled: boolean;
  encoreFloor: EncoreFloorDoor;
  qaEntitled: boolean;
  qaOffer: QaDoor;
  /** TASK-559: the buy-ahead card (a signed-in visitor on a day the
   *  agenda is hidden): only the two paid rows, under a "Coming up" heading.
   *  Absent or false renders the agenda exactly as it always was. */
  ahead?: boolean;
  /** TASK-616 (K176, Love's mail #86): the one-off dated events, already
   *  filtered to upcoming by the caller. Absent/empty = no "Coming up"
   *  card, exactly today's render. */
  comingUp?: UpcomingDatedEvent[];
  /** TASK-616: false on a day the agenda is hidden but dated events exist
   *  (the travel week is the whole point - the "Coming up" card must show
   *  when there is no agenda to ride under). Default true: every existing
   *  caller renders exactly as before. */
  showAgenda?: boolean;
}

/** TASK-616: a whole-day note's day label anchor - noon in the schedule's
 *  own zone, so midnight edges never read the wrong day. */
function noonAnchorMs(date: string, tz: string): number {
  const [y, m, d] = date.split("-").map(Number);
  return wallClockToUtc(y, m, d, 12, 0, tz).getTime();
}

export default function ReadingDayBody({
  tz,
  housewarmingStartsAtMs,
  readingStartsAtMs,
  encoreStartsAtMs,
  qaStartsAtMs,
  signedIn,
  encoreEntitled,
  encoreFloor,
  qaEntitled,
  qaOffer,
  ahead = false,
  comingUp,
  showAgenda = true,
}: ReadingDayBodyProps) {
  /* TASK-616 - group the dated events by their civil date (one bold day
     line per date, the letter's own grammar: "Sunday, November 8" then one
     quiet line per event), the first action in the group riding the row's
     right edge. Pure: same words for the same props, every render. */
  const comingUpGroups: {
    date: string;
    dayLabel: string;
    events: { key: string; clock: string | null; title: string; note?: string }[];
    action?: { label: string; href: string };
  }[] = [];
  for (const e of comingUp ?? []) {
    let g = comingUpGroups.find((x) => x.date === e.date);
    if (!g) {
      g = {
        date: e.date,
        dayLabel: dayWords(e.startsAtMs ?? noonAnchorMs(e.date, tz), tz),
        events: [],
      };
      comingUpGroups.push(g);
    }
    g.events.push({
      key: `${e.date}-${e.time ?? "day"}-${e.title}`,
      clock: e.startsAtMs !== null ? clockWords(e.startsAtMs, tz) : null,
      title: e.title,
      ...(e.note ? { note: e.note } : {}),
    });
    if (!g.action && e.action) g.action = e.action;
  }

  const comingUpCard = comingUpGroups.length > 0 && (
    <div className="card room-card kit-day kit-coming-up">
      <h2 className="kit-h2">Coming up</h2>
      <ul className="kit-rows" aria-label="Coming up">
        {comingUpGroups.map((g) => (
          <li key={g.date}>
            <span>
              <b>{g.dayLabel}</b>
              {g.events.map((e) => (
                <Fragment key={e.key}>
                  <em>{e.clock ? `${e.clock} · ${e.title}` : e.title}</em>
                  {e.note && <em>{e.note}</em>}
                </Fragment>
              ))}
            </span>
            {g.action && (
              <span className="kit-rows-end">
                <Link className="kit-btn kit-btn-main kit-btn-sm" href={g.action.href}>
                  {g.action.label}
                </Link>
              </span>
            )}
          </li>
        ))}
      </ul>
    </div>
  );

  /* TASK-616: on a non-reading day with dated events the agenda card is
     absent and the "Coming up" card stands alone (below). */
  const agendaCard = (
    <div className="card room-card kit-day">
        <h2 className="kit-h2">{ahead ? `Coming up ${dayWords(readingStartsAtMs, tz)}` : "The day's agenda"}</h2>
        {ahead && <p className="kit-text-quiet">These follow the reading. You can unlock them ahead of time.</p>}
        {!ahead && (
          <ReadingDayOpenNotice
            part1On={housewarmingStartsAtMs !== null}
            part3On={encoreStartsAtMs !== null}
            part4On={qaStartsAtMs !== null}
          />
        )}
        <ul className="kit-rows" aria-label={ahead ? "Coming up" : "The day's agenda"}>
        {/* ROW 1 — the Housewarming (TASK-469, block 968,567): free, no
            lock, before the reading, the same door as Row 2 (the two-way
            call itself is Love's own /a/studio action, no code here).
            TASK-473: the button picks Part 1 for the top screen — the
            SAME door as Row 2, so picking either just changes which
            clock word is highlighted, never a different room.
            TASK-499: null start (the switch off) skips the row entirely;
            the agenda then starts at The Reading. */}
        {!ahead && housewarmingStartsAtMs !== null && (
          <li>
            <span>
              <b>{`${clockWords(housewarmingStartsAtMs, tz)} · The Housewarming`}</b>
              <em>Free. Introductions and movement with Love. Everyone&apos;s on camera.</em>
            </span>
            <span className="kit-rows-end">
              {signedIn ? (
                <ReadingPartSelectLink part={1}>Join the Housewarming</ReadingPartSelectLink>
              ) : (
                <SignUpSheetTrigger />
              )}
            </span>
          </li>
        )}

        {/* ROW 2 — the reading itself, free, in the two-way stage above */}
        {!ahead && (
        <li>
          <span>
            <b>{`${clockWords(readingStartsAtMs, tz)} · The Reading`}</b>
            <em>Free. Love reads live, right here on this page.</em>
          </span>
          <span className="kit-rows-end">
            {signedIn ? (
              <ReadingPartSelectLink part={2}>Watch the Reading</ReadingPartSelectLink>
            ) : (
              <SignUpSheetTrigger />
            )}
          </span>
        </li>
        )}

        {/* ROW 3 — the book talk (TASK-473, block 968,624: neutral title,
            no "Encore"/"Playground" word anywhere on /reading; the item
            id, encoreFloor/encoreEntitled names and ENCORE_TIME constant
            are UNCHANGED — only the visible words moved). */}
        {encoreStartsAtMs !== null && (
        <li>
          <span>
            <b>{`${clockWords(encoreStartsAtMs, tz)} · The Book Talk`}</b>
            <em>A live group video call with Love, going deeper into the book.</em>
            {/* who it's for is always said; the price rides only when the
                store answers one (Number One's review, block 968,561).
                TASK-471 (block 968,624): the buy action is the $11
                one-time pass when it's live — "$11 once." — never the
                recurring membership's monthly price mislabeled as such. */}
            {!encoreEntitled && (
              <em>
                {encoreFloor.price
                  ? encoreFloor.passLive
                    ? `${encoreFloor.price} once.`
                    : `Comes with ${encoreFloor.name} and up. ${encoreFloor.price} a month.`
                  : `Comes with ${encoreFloor.name} and up.`}
              </em>
            )}
          </span>
          <span className="kit-rows-end">
            {encoreEntitled ? (
              /* TASK-473: picks Part 3 for the top screen, never a Link
                 to /reading/playground (that address is retired here). */
              <ReadingPartSelectLink part={3}>Join the Book Talk</ReadingPartSelectLink>
            ) : (
              /* TASK-467: "Unlock with {name}" measured 258–328px at
                 kit-btn-sm (nowrap, R-071) — wider than the card's own
                 content width (~308px) on a 360px phone even stacked full
                 width, and a future tier rename could only make it worse.
                 The name/price already live in the quiet line above; the
                 button itself stays short and constant. */
              <ReadingDayUnlockButton
                itemId={encoreFloor.itemId}
                label="Unlock the Book Talk"
                ariaLabel={`Unlock the Book Talk with ${encoreFloor.name}`}
                part={signedIn ? 3 : undefined}
              />
            )}
          </span>
        </li>
        )}

        {/* ROW 4 — the channeled Q&A with Love */}
        {qaStartsAtMs !== null && (
        <li>
          <span>
            <b>{`${clockWords(qaStartsAtMs, tz)} · The Q&A with Love`}</b>
            <em>Bring your questions. Love answers live.</em>
            {!qaEntitled && qaOffer.passLive && qaOffer.price && <em>{`${qaOffer.price} once.`}</em>}
            {/* Evening Star always named (it includes the Q&A); its price
                only when the store answers one */}
            {!qaEntitled && (
              <em>
                {qaOffer.passLive && qaOffer.price ? "Or it comes with " : "Comes with "}
                <Link href={qaOffer.eveningStar.href}>{qaOffer.eveningStar.name}</Link>
                {qaOffer.eveningStar.price ? `. ${qaOffer.eveningStar.price} a month.` : "."}
              </em>
            )}
          </span>
          {/* Love's marks (block 979,231; T-640 R1, ruled C "Both" at desk
              card 972830 and never built): the Q&A row carries a second
              button, Ask a question, opening the question box. Same
              kit-btn-sm, stacked under Join/Unlock (kitx-day-stack). */}
          <span className="kit-rows-end kitx-day-stack">
            {qaEntitled ? (
              /* TASK-473 (course change, block 968,624): picks Part 4 for
                 the top screen, which mounts the room IN PLACE there
                 (ReadingStageDoor, door="qa") — never a Link to /rooms. */
              <ReadingPartSelectLink part={4}>Join the Q&A</ReadingPartSelectLink>
            ) : (
              <ReadingDayUnlockButton
                itemId={qaOffer.itemId}
                label="Unlock the Q&A"
                part={signedIn ? 4 : undefined}
              />
            )}
            <Link className="kit-btn kit-btn-second kit-btn-sm" href={QA_QUESTIONS_PATH}>
              {ASK_A_QUESTION}
            </Link>
          </span>
        </li>
        )}
      </ul>
    </div>
  );

  if (!showAgenda) return comingUpCard || null;
  if (!comingUpCard) return agendaCard;
  /* TASK-616: both cards - the agenda above, "Coming up" below, the ruled
     kitx-flow gap between them. */
  return (
    <div className="kitx-flow">
      {agendaCard}
      {comingUpCard}
    </div>
  );
}
