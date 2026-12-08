import { sendMail, capRemaining, onceWithin, brandShell, letterButton, type OutgoingMail } from "@/lib/mail";
import { siteBase, unsubscribeUrl, isSubscribed, listSubscribersByTag, listActiveSubscribers, markReadingConfirmed } from "@/lib/subscribers";
import { getSiteConfig } from "@/lib/site-config";
import { nextReading, DEFAULT_READING_SCHEDULE, type ReadingSchedule } from "@/lib/reading-schedule";
import { readingDoorHtmlFor } from "@/lib/reading-door";
import { zonedDateParts } from "@/lib/booking-time";
import {
  AUTO_SLOT_BUILTIN,
  EDITABLE_LETTERS,
  composedLetterKeys,
  getAutoSlotLetter,
  getLetterOverride,
  letterHtml,
  type LetterAutoSlot,
} from "@/lib/letters";

/**
 * TASK-389 — the two reading emails: a confirmation on sign-up, and a
 * "don't forget" letter on the reading's own day. On the `lead-magnet.ts`
 * pattern (two pure builders + two send paths), built to ride the EXISTING
 * rail — no new cron, no new queue (decision A). Both letters wear
 * `brandShell` with literal-hex inline styles exactly as `lead-magnet.ts`
 * does; this lane writes zero CSS.
 *
 * AMENDMENT (Number One, after `walk-968036/ASTRA-REVIEW-T389.md`, block
 * 968,132 later) — R1-R7, superseding the original Build 3 in these ways:
 *  R1 — every send (day-of AND the backlog/confirmation sweep) is DIRECT,
 *       through `sendMail` — never `mail-queue.enqueue()`. A letter queued
 *       after the tick's own drain would not be picked up again until
 *       TOMORROW's single daily cron (`vercel.json`'s one line), and the
 *       queue has no expiry — so "enqueue" here means "call sendMail",
 *       despite `enqueueReadingDayOf`'s name (kept verbatim from the
 *       brief's own Build 3, which this amendment corrects in behavior,
 *       not in name). `capRemaining() > 0` is checked before EACH send
 *       (`sendMail` records usage but never enforces the cap itself) and
 *       `nowMs < startsAtMs` is re-evaluated at the moment of each send,
 *       not once at the top of a loop.
 *  R2 — `isSubscribed(email)` right before every send, all four call
 *       sites (day-of, confirmation × sign-up path and sweep) — the tag
 *       outcome and the list snapshot are not send-time truth.
 *  R3 — once-keys are PER RECIPIENT. Day-of:
 *       `reading-dayof:<startsAtMs>:<email>`, 7 days — a capacity stop
 *       leaves the unsent recipients' keys unset so a later tick still
 *       finds them. Confirmation: ONE shared claim,
 *       `reading-confirm:<email>`, 24h, used by BOTH the sign-up route and
 *       the backlog sweep, so the two can never double-send the same soul.
 *       `onceWithin` WRITES its claim before the work runs and fails OPEN
 *       on a KV error (`mail.ts:109-116`) — this is best-effort
 *       at-most-once, not a durable exactly-once guarantee; "never twice"
 *       holds only to that strength.
 *  R4 — the sign-up path checks `capRemaining()` BEFORE claiming — a spent
 *       meter leaves the record unstamped and un-claimed so the very next
 *       tick's sweep is the retry, never a second, parallel send path.
 *  R5 — one schedule policy: `getSiteConfig().reading ?? DEFAULT_READING_SCHEDULE`
 *       — absent config uses the default (which is `on: true`); only an
 *       explicit `on: false` silences the day-of letter.
 *  R6 — the letters' Stage door is the `/reading` page itself, always
 *       (TASK-438, block 968,222: Stage 1 lives ON the page now — the
 *       reading is watched there, so both letters link it directly, never
 *       a member-room path).
 *  R7 — the wall-clock (02:00 gate) and the clock-in-words are both built
 *       here with `Intl.DateTimeFormat` directly (`hour12: false` for the
 *       gate, an "24" hour folded to 0) — `booking-time.ts`'s own
 *       equivalent helper is private/unexported and booking-time.ts stays
 *       untouched (READ-ONLY this lane).
 */

/* ── words, never a live timer (impossible in email) ──────────────────── */

const esc = (url: string) => url.replace(/&/g, "&amp;").replace(/"/g, "&quot;");

/** The only zone this site actually runs on today; anything else falls
 *  back to Intl's own short zone name (e.g. "MDT") rather than a guess. */
const FRIENDLY_ZONE: Record<string, string> = { "America/Denver": "Mountain" };

/** `atMs` — the OCCURRENCE's own instant, not "now" — so a fallback,
 *  non-Denver zone's short name (MDT vs. MST, say) reflects the reading's
 *  own moment rather than whenever this letter happens to be composed. */
function zoneLabel(atMs: number, tz: string): string {
  if (FRIENDLY_ZONE[tz]) return FRIENDLY_ZONE[tz];
  const part = new Intl.DateTimeFormat("en-US", { timeZone: tz, timeZoneName: "longGeneric" })
    .formatToParts(new Date(atMs))
    .find((p) => p.type === "timeZoneName");
  return part?.value ?? tz;
}

/** "1:11 PM" — the occurrence's own clock, computed once at send/build
 *  time from `startsAtMs`. Never a countdown; email cannot run one. */
function clockWords(startsAtMs: number, tz: string): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    hour12: true,
    hour: "numeric",
    minute: "2-digit",
  }).formatToParts(new Date(startsAtMs));
  const at: Record<string, string> = {};
  for (const p of parts) at[p.type] = p.value;
  return `${at.hour}:${at.minute} ${(at.dayPeriod ?? "").toUpperCase()}`;
}

/** R7: minutes past local midnight in `tz`, for the "is it past 02:00
 *  there yet" gate — `booking-time.ts`'s own `zonedWallMinutes` does the
 *  identical Intl walk but is not exported (and that file is READ-ONLY
 *  this lane), so this is that same small, well-established technique
 *  written fresh, not a divergent re-derivation of the zone law. */
function zonedWallClockMinutes(instantMs: number, tz: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    hour12: false,
    hour: "2-digit",
    minute: "2-digit",
  }).formatToParts(new Date(instantMs));
  const at: Record<string, string> = {};
  for (const p of parts) at[p.type] = p.value;
  return (Number(at.hour) % 24) * 60 + Number(at.minute);
}

/* ── the Stage door (R6: the /reading page itself, always) ────────────── */

/* Love's marks (block 979,231): the site's pink gradient (mail.ts's
   letterButton), the same button the join reminder wears */
function readingPill(href: string, words: string): string {
  return letterButton(esc(href), words);
}

/** The Stage link both letters share: the public `/reading` page, ALWAYS
 *  (R6 — Stage 1 is watched ON the page now, so the letter's door is the
 *  page itself, never a room path). */
function stageDoorHtml(words: string): string {
  return readingPill(`${siteBase()}/reading`, words);
}

/* ── the two pure builders ──────────────────────────────────────────── */

/** Sent once, on sign-up (`outcome === "joined"` only — decision B). */
export function readingConfirmationLetter(email: string): OutgoingMail {
  const unsub = unsubscribeUrl(email);
  return {
    to: email,
    subject: "You're on the list for the reading",
    html: brandShell(
      `<p>Welcome, beautiful soul — you're on the list for the reading.</p>
       ${stageDoorHtml("Open the Playground")}
       <p>With love,<br/>One Cocreation</p>`,
      { unsubscribeUrl: unsub },
    ),
    unsubscribeUrl: unsub,
  };
}

/** Sent on the reading's own day, never before 02:00 local and never once
 *  the reading has begun. The words are built fresh from `startsAtMs` +
 *  `tz` — no literal weekday anywhere in this file (the schedule source
 *  decides the day; grep-lintable). */
export function readingDayOfLetter(email: string, startsAtMs: number, tz: string): OutgoingMail {
  const unsub = unsubscribeUrl(email);
  return {
    to: email,
    subject: "Don't forget: the reading is today",
    html: brandShell(
      `<p>Just a gentle note: the reading is today at ${clockWords(startsAtMs, tz)} ${zoneLabel(startsAtMs, tz)}.</p>
       ${stageDoorHtml("Join the reading")}
       <p>With love,<br/>One Cocreation</p>`,
      { unsubscribeUrl: unsub },
    ),
    unsubscribeUrl: unsub,
  };
}

/* ── T-482 hotfix: read Love's own two composed letters first ─────────────
 * The two automated reading letters above were NEVER reading the letters
 * vault — the 2 a.m. day-of send went out 968,624 with the built-in
 * "Don't forget" words instead of her composed letter "Weekly Reading with
 * Love #2". These are the two PRODUCTION keys, confirmed from the live
 * /a/letters list (the Admiral, via Number One, block 968,624 later) —
 * named constants, never re-derived or guessed. Her words are rendered
 * with the SAME renderer `/api/admin/letters/send/route.ts` uses
 * (`letterHtml`, with the identical seeded-only `webUrl` derivation), and
 * NOTHING is appended to them — no signature, no stage-door pill; a
 * composed letter carries its own doors in its own body. A slot set later
 * (T-482 part 2, `letters.ts`'s `letters:auto`) overrides these hardcoded
 * defaults when present; these two constants are only the FALLBACK layer
 * under it. */

export const READING_CONFIRMATION_LETTER_KEY = "weekly-reading-with-love";
export const READING_DAYOF_LETTER_KEY = "weekly-reading-with-love-2";

/** `key`'s composed letter, rendered — or null when it has no override
 *  saved, that override's body is blank, or the vault errors. Fails
 *  CLOSED to null: the caller's own built-in words are the fallback, this
 *  function never throws into a send path. */
async function composedLetterMailFor(email: string, key: string): Promise<OutgoingMail | null> {
  try {
    const override = await getLetterOverride(key);
    if (!override || !override.body.trim()) return null;
    const unsub = unsubscribeUrl(email);
    const seeded = (EDITABLE_LETTERS as readonly string[]).includes(key);
    const webUrl = seeded ? `/letters/${key}` : undefined;
    return {
      to: email,
      subject: override.subject,
      html: letterHtml(override.body, { webUrl, unsubscribeUrl: unsub }),
      unsubscribeUrl: unsub,
    };
  } catch (err) {
    console.error(`reading-letters: composed-letter lookup failed (${key}), falling back to the built-in words:`, err);
    return null;
  }
}

/* ── T-482 part 2: the "Sends automatically" slot overrides the hardcoded
 * default above, when the operator has set one from `/a/letters/[key]`.
 * `effectiveAutoSlot()` is the ONE place both this file's send path and
 * the admin route's own GET resolve a slot's three-way state — never
 * re-derived twice (review, block 968,624+). */

/** The hardcoded default per slot (Part 1's own two constants) — the one
 *  small map both `effectiveAutoSlot()` and the admin route's GET read,
 *  named here since these two constants are this file's own. */
export const READING_AUTO_DEFAULTS: Record<LetterAutoSlot, string> = {
  "reading-confirm": READING_CONFIRMATION_LETTER_KEY,
  "reading-dayof": READING_DAYOF_LETTER_KEY,
};

/** The letter key ACTUALLY riding `slot` today: the literal
 *  `AUTO_SLOT_BUILTIN` when Love's letters are explicitly off for this
 *  slot (the built-in words send — never the hardcoded default either),
 *  the composed letter itself when one is set, or — absent, or a
 *  stale/non-composed key (a deleted or renamed letter; review BLOCKER: a
 *  slot naming a non-composed key is ignored and treated as unset) — the
 *  hardcoded default. */
export async function effectiveAutoSlot(slot: LetterAutoSlot): Promise<string> {
  const raw = await getAutoSlotLetter(slot); // fails closed to null on a KV error
  if (raw === AUTO_SLOT_BUILTIN) return AUTO_SLOT_BUILTIN;
  if (raw && (await composedLetterKeys()).includes(raw)) return raw;
  return READING_AUTO_DEFAULTS[slot];
}

/** The confirmation actually sent: `effectiveAutoSlot("reading-confirm")`
 *  — Love's own letter (the slot's pick, or the hardcoded default when
 *  no slot is set), the built-in `readingConfirmationLetter` when the
 *  slot is explicitly turned off, or (either has no words yet) that same
 *  built-in fallback. */
export async function buildReadingConfirmationLetter(email: string): Promise<OutgoingMail> {
  const key = await effectiveAutoSlot("reading-confirm");
  if (key === AUTO_SLOT_BUILTIN) return readingConfirmationLetter(email);
  return (await composedLetterMailFor(email, key)) ?? readingConfirmationLetter(email);
}

/** The day-of letter actually sent: `effectiveAutoSlot("reading-dayof")`
 *  — the same triad. */
export async function buildReadingDayOfLetter(email: string, startsAtMs: number, tz: string): Promise<OutgoingMail> {
  const key = await effectiveAutoSlot("reading-dayof");
  if (key === AUTO_SLOT_BUILTIN) return readingDayOfLetter(email, startsAtMs, tz);
  return (await composedLetterMailFor(email, key)) ?? readingDayOfLetter(email, startsAtMs, tz);
}

/* ── the two send paths (R1: direct sendMail, never a post-drain enqueue) ── */

/** Lane B (block 978,929): at the moment of the send, and only there, the
 *  copy's links to the site's own /reading become this reader's signed door
 *  (reading-door.ts). The builders above stay pure and plain, so a preview or
 *  a test never carries a key. */
async function withDoor(mail: OutgoingMail): Promise<OutgoingMail> {
  return { ...mail, html: await readingDoorHtmlFor(mail.to, mail.html) };
}

const CONFIRM_ONCE_WINDOW_MS = 24 * 3600_000; // R3
const DAYOF_ONCE_WINDOW_MS = 7 * 24 * 3600_000; // R3
const EARLIEST_WALL_MINUTES = 2 * 60; // 02:00, in the schedule's own zone

export type ReadingConfirmationResult = "sent" | "skippedCap" | "skippedClaimed" | "skippedUnsubscribed";

/**
 * The confirmation's ONE send path — called by BOTH the subscribe route
 * (immediate, on `outcome === "joined"`) and the backlog sweep below
 * (decision E), so the two share R3's single per-recipient claim and can
 * never double-send the same soul. Order, RULED: capacity → subscribed? →
 * claim → send → stamp — R4's own words ("the sign-up confirmation checks
 * capRemaining() first"), mirrored here for the sweep's own call so both
 * paths agree. Capacity is checked BEFORE the claim so a spent meter never
 * burns the 24h claim window — the record stays unstamped and unclaimed,
 * so the very next tick's sweep is the retry. `isSubscribed` still sits
 * immediately before the claim+send pair (R2) so an opt-out landing
 * between the list snapshot and the send is honored either way.
 */
export async function sendReadingConfirmation(email: string): Promise<ReadingConfirmationResult> {
  if (!((await capRemaining()) > 0)) return "skippedCap"; // R4: capacity checked FIRST
  if (!(await isSubscribed(email))) return "skippedUnsubscribed";
  if (!(await onceWithin(`reading-confirm:${email}`, CONFIRM_ONCE_WINDOW_MS))) return "skippedClaimed";
  await sendMail("news", await withDoor(await buildReadingConfirmationLetter(email)));
  await markReadingConfirmed(email);
  return "sent";
}

export type ReadingDayOfResult = "sent" | "skippedCap" | "skippedLate" | "skippedClaimed" | "skippedUnsubscribed";

/**
 * The day-of's ONE send path, one recipient at a time. `Date.now() >=
 * startsAtMs` is re-checked HERE — at the moment of THIS send (R1), a
 * fresh reading every call, not the `nowMs` the sweep started with — so a
 * reading that begins partway through a long recipient list stops sending
 * immediately rather than mailing a late "don't forget" to the tail of
 * the list.
 */
export async function sendReadingDayOf(email: string, startsAtMs: number, tz: string): Promise<ReadingDayOfResult> {
  if (Date.now() >= startsAtMs) return "skippedLate";
  if (!((await capRemaining()) > 0)) return "skippedCap";
  if (!(await isSubscribed(email))) return "skippedUnsubscribed";
  if (!(await onceWithin(`reading-dayof:${startsAtMs}:${email}`, DAYOF_ONCE_WINDOW_MS))) return "skippedClaimed";
  await sendMail("news", await withDoor(await buildReadingDayOfLetter(email, startsAtMs, tz)));
  return "sent";
}

/* ── the tick's added call ─────────────────────────────────────────────── */

export interface ReadingTickStats {
  dayOfSent: number;
  confirmSent: number;
  skippedCap: number;
  skippedLate: number;
}

/** Decision E: every `reading`-tagged record with no `readingConfirmedAt`
 *  mark gets the confirmation once, then the stamp — souls who joined
 *  between PR #41's deploy and this lane's landing are owed the letter
 *  they never got. Schedule-independent; runs every tick regardless of
 *  today's reading day. A single failed send (SMTP, a spent meter) is
 *  logged and skipped — never lets one soul's failure stop the rest. */
async function sweepReadingConfirmations(stats: ReadingTickStats): Promise<void> {
  const records = await listSubscribersByTag("reading");
  for (const rec of records) {
    if (rec.readingConfirmedAt) continue; // the durable dedup — decision E's mark
    try {
      const result = await sendReadingConfirmation(rec.email);
      if (result === "sent") stats.confirmSent++;
      else if (result === "skippedCap") stats.skippedCap++;
    } catch (err) {
      console.error("reading-letters: backlog confirmation failed:", rec.email, err);
    }
  }
}

/** T-484 (walk item #2) — the day-of gate's ONE shared due-check, factored
 *  out of `sendDayOfIfDue` so a single new sign-up's immediate send (below)
 *  can never drift from the tick's own rule: today is the occurrence's own
 *  day (R5's schedule, in ITS zone), before the reading starts, and past
 *  02:00 local. Returns the occurrence's own `startsAtMs`/`tz` (exactly what
 *  `sendReadingDayOf` needs) when due right now, `null` otherwise — never a
 *  guess, never a second policy.
 *  TASK-519: exported — the join reminder rides this SAME gate verbatim
 *  (join-letters.ts), so the day-of letter and the join reminder can never
 *  disagree about when "the reading's own day" begins. Behavior unchanged. */
export async function dueOccurrenceNow(nowMs: number): Promise<{ startsAtMs: number; tz: string } | null> {
  const { reading } = await getSiteConfig();
  const schedule: ReadingSchedule = reading ?? DEFAULT_READING_SCHEDULE;
  const occurrence = nextReading(schedule, nowMs);
  if (!occurrence) return null; // on:false, or an invalid schedule — no day-of letter (R5)
  if (nowMs >= occurrence.startsAtMs) return null; // never after the reading has begun

  const { date: occDate } = zonedDateParts(new Date(occurrence.startsAtMs), schedule.tz);
  const { date: todayDate } = zonedDateParts(new Date(nowMs), schedule.tz);
  if (occDate !== todayDate) return null; // the occurrence doesn't start today, in the schedule's own zone
  if (zonedWallClockMinutes(nowMs, schedule.tz) < EARLIEST_WALL_MINUTES) return null; // before 02:00 local

  return { startsAtMs: occurrence.startsAtMs, tz: schedule.tz };
}

/** The day-of half — schedule-dependent (R5: `getSiteConfig().reading ??
 *  DEFAULT_READING_SCHEDULE`; an explicit `on: false` is the only thing
 *  that silences it). No-ops quietly when today isn't a reading day, or
 *  it's before 02:00 local, or the reading has already begun. */
async function sendDayOfIfDue(nowMs: number, stats: ReadingTickStats): Promise<void> {
  const due = await dueOccurrenceNow(nowMs);
  if (!due) return;

  // T-577: the WHOLE mailing list (every record not opted out), not only the
  // "reading" tag. Once-key, isSubscribed and the cap are unchanged below.
  const records = await listActiveSubscribers();
  for (const rec of records) {
    try {
      const result = await sendReadingDayOf(rec.email, due.startsAtMs, due.tz);
      if (result === "sent") stats.dayOfSent++;
      else if (result === "skippedCap") stats.skippedCap++;
      else if (result === "skippedLate") stats.skippedLate++;
    } catch (err) {
      console.error("reading-letters: day-of send failed:", rec.email, err);
    }
  }
}

/**
 * T-484 (walk item #2) — a LATE sign-up's own immediate send: the tick
 * (`sendDayOfIfDue` above, on EVERY `/api/mail/tick` — the Vercel crons
 * plus the VPS crontab every 10 minutes) already reaches a late sign-up
 * at the very next tick, via the per-recipient once-key (R3) — a soul who
 * joins between ticks is simply unclaimed until then, never skipped. This
 * closes that up-to-10-minute gap for the ONE soul who just signed up:
 * called right after their confirmation send, in the subscribe route,
 * with `Date.now()` at that exact moment. Shares `dueOccurrenceNow()`
 * (the SAME due-check the tick uses — never a second policy) and
 * `sendReadingDayOf()`'s own once-key, so whichever of the two — this
 * immediate call or the next tick's sweep — runs first wins the claim and
 * the other finds it already spent: never twice, whichever arrives first. */
export async function sendDayOfToOneIfDue(email: string, nowMs: number): Promise<ReadingDayOfResult | "notDue"> {
  const due = await dueOccurrenceNow(nowMs);
  if (!due) return "notDue";
  return sendReadingDayOf(email, due.startsAtMs, due.tz);
}

/**
 * The tick's one added call (Build 3, amended R1-R7). Direct sends only —
 * never `mail-queue.enqueue()` (R1: a letter queued after the drain would
 * ride TOMORROW's single daily cron, and the queue has no expiry) — so
 * this needs no drain of its own; it runs after the existing one. Never
 * throws into the tick's response: each half is independently guarded, so
 * a failure in one never silences the other.
 */
export async function enqueueReadingDayOf(nowMs: number): Promise<ReadingTickStats> {
  const stats: ReadingTickStats = { dayOfSent: 0, confirmSent: 0, skippedCap: 0, skippedLate: 0 };
  try {
    await sweepReadingConfirmations(stats);
  } catch (err) {
    console.error("reading-letters: confirmation sweep failed:", err);
  }
  try {
    await sendDayOfIfDue(nowMs, stats);
  } catch (err) {
    console.error("reading-letters: day-of send failed:", err);
  }
  return stats;
}
