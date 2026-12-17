import { capRemaining, onceWithin, sendMail } from "@/lib/mail";
import { composedLetterKeys, createLetter, getLetterOverride, isLetterKey, letterHtml, saveLetterOverride, touchLetterMeta } from "@/lib/letters";
import { offerNotifyTo } from "@/lib/pwyc-letters";
import { siteBase } from "@/lib/subscribers";
import { getSiteConfig } from "@/lib/site-config";
import { DEFAULT_READING_SCHEDULE, nextReading, type ReadingSchedule } from "@/lib/reading-schedule";
import { READING_COVER_SRC } from "@/lib/reading-cover";
import { zonedDateParts } from "@/lib/booking-time";
import { createHash } from "crypto";
import { sendLetterToList } from "@/lib/list-send";
import { loadReplays } from "@/lib/replays-source";
import type { AboutVideo } from "@/lib/about-content";

/**
 * THE WEEKLY DRAFT (TASK-534, Wednesday half) - Love's "next reading" letter,
 * written for her every Tuesday and mailed to her as a DRAFT. Love reviews
 * every letter before it goes out (the Admiral, block 969,308).
 *
 * THE ONE LAW: nothing here reaches the list on its own EXCEPT the replays
 * catch-up letter. The weekly next-reading letter is only ever a draft: its
 * only mail is the review copy to the operator recipient set (Love's notice
 * address plus OPERATOR_EMAILS), and the list send stays the existing panel
 * at /a/letters/<key> (typed headcount, optional schedule, the drip queue),
 * pressed by an operator.
 *
 * THE ONE EXCEPTION (T-638, the Admiral, block 972,725): "we should get in
 * the habit of sending these replays out shortly after ... it would go out
 * the day we get to add it", answered A on the Desk: SENDS ON ITS OWN. The
 * replays catch-up letter, and ONLY that letter, goes to the whole list the
 * tick that finds a new replay. It takes the existing list-send path
 * (`sendLetterToList` in list-send.ts, the same queue, subscribed guard,
 * hourly cap and send record as the /a/letters send route), once per replay
 * id set (claimOnce), never on the first run (the baseline), and only while
 * the operator kill switch `replaysAutoSend` is not saved `false` (absent
 * means ON). With the switch off, or if the send fails, it falls back to the
 * old behaviour: a draft in the room and a review copy to Love.
 *
 * DERIVE-OR-DASH: the date and the clock come ONLY from the reading schedule
 * (`getSiteConfig().reading ?? DEFAULT_READING_SCHEDULE`, the same source the
 * countdown and the day-of letter read) through `nextReading`. A schedule
 * that is off means no draft, no mail, one log line. Nothing about the
 * Housewarming is promised: Love is rethinking that part, and the letter
 * names the reading's own time (the schedule's `time`) whether the
 * Housewarming switch is on or off.
 *
 * THE RECAP HALF (TASK-538): `draftReplayLetter` is a second guarded step in
 * `draftReadingLetters`, beside the weekly one. It reuses `claimOnce` /
 * `releaseOnce`, `sendReviewCopy` and the `after-reading-` prefix in
 * reading-draft-keys.ts. Trigger: a replay id the site has not seen. The
 * FIRST run only records the current ids (nothing drafts), the seen-set is
 * written only AFTER the draft exists, only ever grows, and a fail-closed
 * loader (empty, null, throw) never resets it and never drafts.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
/** the draft is made for the next occurrence that starts MORE than 24 hours
 *  away (the day-of letter owns the last day) and within 8 days. */
const MIN_LEAD_MS = DAY_MS;
const MAX_LEAD_MS = 8 * DAY_MS;
const TUESDAY = 2;

/* ── the pure words ─────────────────────────────────────────────────────── */

/* TASK-601 (block 971,279): Love's standing adjustment 3: the LETTER reads
   the zone's exact short abbreviation from Intl (MDT until the November
   clock change, MST after), never the friendly word. The FRIENDLY_ZONE
   short-cut is gone from this module; the home page hero keeps "Mountain"
   (its own zoneLabel in ReadingHeroCountdown / sections.tsx, not this lane). */
function zoneLabel(atMs: number, tz: string): string {
  const part = new Intl.DateTimeFormat("en-US", { timeZone: tz, timeZoneName: "longGeneric" })
    .formatToParts(new Date(atMs))
    .find((p) => p.type === "timeZoneName");
  return part?.value ?? tz;
}

function clockWords(atMs: number, tz: string): string {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: tz, hour12: true, hour: "numeric", minute: "2-digit" }).formatToParts(
    new Date(atMs),
  );
  const at: Record<string, string> = {};
  for (const p of parts) at[p.type] = p.value;
  return `${at.hour}:${at.minute} ${(at.dayPeriod ?? "").toUpperCase()}`;
}

function dayWords(atMs: number, tz: string): string {
  return new Intl.DateTimeFormat("en-US", { timeZone: tz, weekday: "long", month: "long", day: "numeric" }).format(new Date(atMs));
}

/** "Sunday, October 11 at 1:11 PM MDT" - every word from the instant and
 *  the schedule's own zone, never typed. */
export function whenWords(startsAtMs: number, tz: string): string {
  return `${dayWords(startsAtMs, tz)} at ${clockWords(startsAtMs, tz)} ${zoneLabel(startsAtMs, tz)}`;
}

/** The reading's own calendar date in the schedule's zone (the key's date). */
export function readingDateKey(startsAtMs: number, tz: string): string {
  return zonedDateParts(new Date(startsAtMs), tz).date;
}

export function nextReadingKey(startsAtMs: number, tz: string): string {
  return `next-reading-${readingDateKey(startsAtMs, tz)}`;
}

/* Love's own sign-off (her mail of 2026-10-06, adjustment 8), her words and
   her emoji exactly as she wrote them; the house no-emoji law is for OUR
   words, never hers. The no-break space before Love is the Admiral's pin
   (block 971,510): it sits Love over the rainbow and star, and a plain
   space would collapse in the mail HTML. */
export const LOVE_SIGN_OFF = "Smiles\n\u00a0Love\n🌈💫\n\nAs Always. IAM, WE ARE One.\nOneCocreation";

/* Adjustment 7, her words verbatim (she wrote MST here and it stays hers). */
const LIVES_PARAGRAPH =
  "Love's weekly YouTube Lives, Monday, Wednesday and Friday, Live with Love or A Moment with Love, will continue as long as signal allows, at 11:11 MST. Keep those notifications on, as she may show up at other Angel number times to adjust for the signal needed. We appreciate your ability to Flow with the Go.";

/** Love's voice, her sign-off, no em dash, no Housewarming promise. The hero
 *  is the stage's own cover (READING_COVER_SRC) made absolute through
 *  siteBase(); the one button says the reading's own time. Round 2 (the
 *  Admiral's pins on the forge render): the date-time words in the reading
 *  paragraph are bold, and the one button rides INLINE right under that
 *  paragraph through the positional !pill: directive; the end-of-letter cta
 *  stays empty for this letter, so the letter has exactly one button.
 *  T-643 (his pin on oc-t601-letter, block 974,067: "move the item 1 to
 *  item 2 position"): the replay block (the "Missed one?" paragraph and its
 *  "Watch the replays" link, one unit) opens the letter, and the reading
 *  paragraph with its inline time button follows as item 2. */
export function nextReadingLetter(startsAtMs: number, tz: string): { subject: string; body: string } {
  const when = whenWords(startsAtMs, tz);
  return {
    subject: `The next reading: ${when}`,
    body: [
      `!hero: ${siteBase()}${READING_COVER_SRC}`,
      "Hello, beautiful soul!",
      "Missed one? Every replay is kept for you in the Heart Field.",
      "[Watch the replays](/replays)",
      `The next reading is **${when}**. Come and read with me, free.`,
      `!pill: ${clockWords(startsAtMs, tz)} | /reading`,
      LIVES_PARAGRAPH,
      LOVE_SIGN_OFF,
    ].join("\n\n"),
  };
}

/** The Tuesday rule as a pure decision: the schedule's own zone says it is
 *  Tuesday (or `force`, the operator poke), a reading is published, still
 *  upcoming, more than 24 hours and at most 8 days away. Returns the
 *  occurrence or null (skip, say nothing). */
export function draftableReading(
  schedule: ReadingSchedule,
  nowMs: number,
  force = false,
): { startsAtMs: number; tz: string } | null {
  const next = nextReading(schedule, nowMs);
  if (!next || next.phase !== "upcoming") return null;
  if (!force && zonedDateParts(new Date(nowMs), schedule.tz).weekday !== TUESDAY) return null;
  const lead = next.startsAtMs - nowMs;
  if (lead <= MIN_LEAD_MS || lead > MAX_LEAD_MS) return null;
  return { startsAtMs: next.startsAtMs, tz: schedule.tz };
}

/* ── who gets the review copy ───────────────────────────────────────────── */

const EMAIL_RE = /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/;

/** Love's notice address plus the OPERATOR_EMAILS allowlist: lowercased,
 *  trimmed, deduped, and only well-formed single addresses (a header-injection
 *  or list-typo can never become a recipient). Never a subscriber. */
export function reviewRecipients(
  operatorEmailsEnv: string | undefined = process.env.OPERATOR_EMAILS,
  notify: string = offerNotifyTo(),
): string[] {
  const all = [notify, ...(operatorEmailsEnv ?? "").split(",")].map((e) => e.trim().toLowerCase()).filter(Boolean);
  return [...new Set(all)].filter((e) => EMAIL_RE.test(e));
}

const escAttr = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** The review copy's HTML: the letter exactly as it would render, with a
 *  note above it that it was prepared automatically and nothing has gone to
 *  the list, and a plain link to open it. Literal hex and inline style are
 *  the mail shell's own idiom (inboxes do not resolve var()). */
export function reviewCopyHtml(key: string, body: string, mode: "draft" | "sent" = "draft"): string {
  const openUrl = `${siteBase()}/a/letters/${escAttr(key)}`;
  const noteWords =
    mode === "sent"
      ? "This letter went to the list on its own, the day the replay was added. This is your copy."
      : "This letter was prepared automatically for Love&#39;s review. Nothing has gone to the list.";
  const note =
    `<div style="max-width:552px;margin:0 auto;padding:14px 24px;background:#2b2733;color:#E9E2F2;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.6;border-bottom:1px solid rgba(139,118,196,.34);">` +
    `<b>${noteWords}</b></div>`;
  const link =
    `<div style="max-width:552px;margin:0 auto;padding:18px 24px;background:#2b2733;color:#E9E2F2;font-family:Arial,Helvetica,sans-serif;font-size:14px;text-align:center;">` +
    `<a href="${openUrl}" style="color:#E7B2C3;">${mode === "sent" ? "Open it to see the send" : "Open it to edit and send"}</a></div>`;
  const html = letterHtml(body, { webUrl: openUrl });
  const withNote = /<body[^>]*>/.test(html) ? html.replace(/<body[^>]*>/, (m) => `${m}\n${note}`) : note + html;
  return withNote.includes("</body>") ? withNote.replace("</body>", `${link}</body>`) : withNote + link;
}

/* ── the once-key (a KV marker, SET NX before the letter is made) ────────── */

const ONCE_TTL_S = 90 * 24 * 3600;
const REVIEW_ONCE_MS = 14 * DAY_MS;

function restEnv(): { url: string; token: string } | null {
  const url = process.env.KV_REST_API_URL;
  const token = process.env.KV_REST_API_TOKEN;
  return url && token ? { url, token } : null;
}

async function kv(cmd: unknown[]): Promise<unknown> {
  const rest = restEnv();
  if (!rest) throw new Error("no vault");
  const res = await fetch(rest.url, {
    method: "POST",
    headers: { Authorization: `Bearer ${rest.token}`, "Content-Type": "application/json" },
    body: JSON.stringify(cmd),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`reading-week-drafts: KV ${res.status}`);
  return ((await res.json()) as { result: unknown }).result;
}

const onceKey = (kind: string, id: string) => `letters:draft-once:${kind}:${id}`;

/** "own" = this call owns the draft; "taken" = already made. Fails CLOSED
 *  ("down") on any KV trouble: no vault, no draft; the next tick retries. */
async function claimOnce(kind: string, id: string): Promise<"own" | "taken" | "down"> {
  try {
    return (await kv(["SET", onceKey(kind, id), "1", "NX", "EX", String(ONCE_TTL_S)])) === "OK" ? "own" : "taken";
  } catch {
    return "down";
  }
}

async function releaseOnce(kind: string, id: string): Promise<void> {
  try {
    await kv(["DEL", onceKey(kind, id)]);
  } catch {
    /* the marker expires by itself; a stuck one only delays a retry */
  }
}

/* ── the review copy ────────────────────────────────────────────────────── */

/** Direct `sendMail("news", ...)` (R1 of reading-letters.ts: a queued copy
 *  would wait for the next tick), capacity checked before EACH send, one
 *  claim per recipient per letter. Returns how many went out. A failed send
 *  is logged and skipped; the draft stays in the room either way. */
export async function sendReviewCopy(key: string, subject: string, body: string, mode: "draft" | "sent" = "draft"): Promise<number> {
  const to = reviewRecipients();
  if (to.length === 0) {
    console.error("reading-week-drafts: no valid review recipients; the draft is in the room");
    return 0;
  }
  const html = reviewCopyHtml(key, body, mode);
  const subjectLine = mode === "sent" ? `Sent to the list: ${subject}` : `Draft for your review: ${subject}`;
  let sent = 0;
  for (const email of to) {
    try {
      if ((await capRemaining()) <= 0) break;
      if (!(await onceWithin(`review:${key}:${email}`, REVIEW_ONCE_MS))) continue;
      await sendMail("news", { to: email, subject: subjectLine, html });
      sent++;
    } catch (err) {
      console.error("reading-week-drafts: review copy failed:", err);
    }
  }
  return sent;
}

/* ── the weekly draft ───────────────────────────────────────────────────── */

export type NextReadingDraftOutcome = "drafted" | "already" | "skipped" | "error";
/** the recap half (T-538): "baselined" = first run, ids recorded, no draft */
export type ReplayDraftOutcome = NextReadingDraftOutcome | "baselined" | "sent";

export interface DraftStats {
  nextReading: NextReadingDraftOutcome;
  replay: ReplayDraftOutcome;
  reviewSent: number;
  key?: string;
  /** T-638: copies queued for the list by the automatic replays letter */
  replayQueued?: number;
}

export async function draftNextReadingLetter(
  nowMs: number,
  opts: { force?: boolean } = {},
): Promise<{ outcome: NextReadingDraftOutcome; key?: string; subject?: string; body?: string }> {
  const schedule = (await getSiteConfig()).reading ?? DEFAULT_READING_SCHEDULE;
  const due = draftableReading(schedule, nowMs, opts.force === true);
  if (!due) return { outcome: "skipped" };
  const key = nextReadingKey(due.startsAtMs, due.tz);
  const id = readingDateKey(due.startsAtMs, due.tz);
  const claim = await claimOnce("next-reading", id);
  if (claim === "down") {
    console.error("reading-week-drafts: the vault is unreachable; no draft this tick");
    return { outcome: "error", key };
  }
  if (claim === "taken") {
    const existing = await getLetterOverride(key);
    return existing?.body ? { outcome: "already", key, subject: existing.subject, body: existing.body } : { outcome: "already", key };
  }
  const words = nextReadingLetter(due.startsAtMs, due.tz);
  try {
    try {
      await createLetter({ key, title: words.subject, audience: "list" });
    } catch (err) {
      /* the second guard: the letter exists (a crash between the two writes
         left it empty, or a hand made it). Never overwrite words; only fill
         an empty body. */
      if (!(err instanceof Error && err.message.includes("already exists"))) throw err;
    }
    const have = await getLetterOverride(key);
    if (have?.body) return { outcome: "already", key, subject: have.subject, body: have.body };
    await saveLetterOverride(key, { subject: words.subject, body: words.body, audience: "members" });
  } catch (err) {
    await releaseOnce("next-reading", id);
    console.error("reading-week-drafts: could not make the draft:", err);
    return { outcome: "error", key };
  }
  return { outcome: "drafted", key, ...words };
}

/* ── the recap draft (T-538) ────────────────────────────────────────────── */

const SEEN_KEY = "letters:replays-seen";
const MAX_TITLES = 3;
const TITLE_CAP = 100;

/** Titles come from YouTube or Love's own rows and are UNTRUSTED text placed
 *  inside a markdown-ish body that goes to the whole list. Strip control and
 *  line-break characters, the link/emphasis characters `[ ] ( ) * _`, and any
 *  leading `!` (a directive), collapse spaces, cap at 100. BEFORE composing. */
export function replayTitle(raw: unknown): string {
  const t = String(raw ?? "")
    .replace(/[\r\n\t\u2028\u2029]/g, " ")
    .replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, "")
    .replace(/[\[\]()*_]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^[!\s]+/, "");
  return t.slice(0, TITLE_CAP).trim();
}

/** Love's voice and sign-off, no em dash. One title names it; several say so.
 *  TASK-601: the recap letter carries adjustments 2, 4 and 8 only: the
 *  greeting's exclamation, no "members" word (the sign-in line says what it
 *  takes without it), and her own sign-off. Its subject stays. */
export function afterReadingLetter(rawTitles: unknown[]): { subject: string; body: string } {
  const titles = rawTitles.map(replayTitle).filter(Boolean);
  const subject =
    rawTitles.length > 1 ? "New replays are here" : titles[0] ? `The replay is here: ${titles[0]}` : "The replay is here";
  return {
    subject,
    body: [
      "Hello, beautiful soul!",
      "The latest reading is now kept in the Replays, to play again whenever you like.",
      ...(titles.length ? [titles.slice(0, MAX_TITLES).join("\n")] : []),
      "!cta: Watch the replay | /replays",
      "All it takes to watch is your email and a six-digit code.",
      LOVE_SIGN_OFF,
    ].join("\n\n"),
  };
}

/** T-638: the title as the catch-up list shows it: the part before " | " when
 *  present, run through replayTitle (untrusted text), and any stray bar
 *  dropped so a title can never split the `!item:` directive. */
export function catchUpTitle(raw: unknown): string {
  const head = String(raw ?? "").split(" | ")[0];
  return replayTitle(head).replace(/\|/g, " ").replace(/\s+/g, " ").trim();
}

/* His sign-off for this letter carries the no-break space before Love
   (the approved forge render), then her five lines exactly. */
const CATCH_UP_SIGN_OFF = LOVE_SIGN_OFF.replace("Smiles\nLove", "Smiles\n\u00a0Love");

/** T-638 (block 972,725): THE REPLAYS CATCH-UP LETTER. `all` is the FULL
 *  replay list in site order (numbered 1..n), `freshIds` the ids new this
 *  tick (each marked NEW). One new: the subject names it; several: "New
 *  replays are here". One button to /replays. No em dash, no arrow. */
export function replaysCatchUpLetter(
  all: { id: string; title: unknown }[],
  freshIds: string[],
): { subject: string; body: string } {
  const fresh = new Set(freshIds);
  const rows = all
    .map((v) => ({ id: v.id, title: catchUpTitle(v.title), isNew: fresh.has(v.id) }))
    .filter((r) => r.title);
  const newRows = rows.filter((r) => r.isNew);
  const many = freshIds.length > 1;
  const top = newRows[0]?.title ?? "";
  const subject = many ? "New replays are here" : top ? `Catch up on the replays: ${top}` : "Catch up on the replays";
  const opener = many
    ? "New readings are in the Replays today."
    : top
      ? `A new reading is in the Replays today: **${top}**.`
      : "A new reading is in the Replays today.";
  return {
    subject,
    body: [
      `!hero: ${siteBase()}${READING_COVER_SRC}`,
      "Hello, beautiful soul!",
      opener,
      "Missed one? Get caught up. Every reading is kept for you, to play again whenever you like.",
      rows.map((r) => `!item: ${r.title}${r.isNew ? " | NEW" : ""}`).join("\n"),
      "!pill: Watch the replays | /replays",
      "All it takes to watch is your email and a six-digit code.",
      CATCH_UP_SIGN_OFF,
    ].join("\n\n"),
  };
}

export type ReplayDraftResult = { outcome: ReplayDraftOutcome; key?: string; subject?: string; body?: string; queued?: number };

export async function draftReplayLetter(
  nowMs: number,
  config: { replays?: AboutVideo[]; reading?: ReadingSchedule; replaysAutoSend?: boolean },
): Promise<ReplayDraftResult> {
  let videos: unknown;
  try {
    videos = await loadReplays(config, { allowFetch: true });
  } catch (err) {
    console.error("reading-week-drafts: replay loader failed:", err);
    return { outcome: "error" };
  }
  /* fail closed: nothing (or something that is not a list) is "no news",
     never "everything is gone" */
  if (!Array.isArray(videos)) return { outcome: "skipped" };
  const list = (videos as AboutVideo[]).filter((v) => v && typeof v.id === "string" && v.id);
  if (list.length === 0) return { outcome: "skipped" };

  let seenIds: string[] | null;
  try {
    const raw = (await kv(["GET", SEEN_KEY])) as string | null;
    if (raw === null || raw === undefined) seenIds = null;
    else {
      const parsed: unknown = JSON.parse(raw);
      if (!Array.isArray(parsed) || parsed.some((x) => typeof x !== "string")) throw new Error("the seen-set is not a list of ids");
      seenIds = parsed as string[];
    }
  } catch (err) {
    console.error("reading-week-drafts: the seen-set is unreadable; no recap this tick:", err);
    return { outcome: "error" };
  }
  const writeSeen = async (ids: string[]): Promise<boolean> => {
    try {
      await kv(["SET", SEEN_KEY, JSON.stringify([...new Set(ids)])]);
      return true;
    } catch (err) {
      console.error("reading-week-drafts: could not write the seen-set:", err);
      return false;
    }
  };
  const allIds = list.map((v) => v.id);

  /* the baseline trap: day one records what already exists and drafts nothing */
  if (seenIds === null) return { outcome: (await writeSeen(allIds)) ? "baselined" : "error" };

  const known = new Set(seenIds);
  const fresh = list.filter((v, i) => !known.has(v.id) && allIds.indexOf(v.id) === i);
  if (fresh.length === 0) return { outcome: "skipped" };
  const union = [...seenIds, ...allIds];

  const tz = (config.reading ?? DEFAULT_READING_SCHEDULE).tz;
  const date = zonedDateParts(new Date(nowMs), tz).date;
  const onceId = createHash("sha256").update(fresh.map((v) => v.id).sort().join(",")).digest("hex").slice(0, 24);
  const claim = await claimOnce("after-reading", onceId);
  if (claim === "down") {
    console.error("reading-week-drafts: the vault is unreachable; no recap draft this tick");
    return { outcome: "error" };
  }
  if (claim === "taken") {
    /* a draft for exactly these ids exists (the seen-set write failed after
       it): catch the seen-set up, make nothing new */
    await writeSeen(union);
    return { outcome: "already" };
  }

  /* T-638: the kill switch. Absent means ON (his A, block 972,725); only an
     explicit saved `false` falls back to the draft for Love. */
  const auto = config.replaysAutoSend !== false;
  const words = auto
    ? replaysCatchUpLetter(list, fresh.map((v) => v.id))
    : afterReadingLetter(fresh.map((v) => v.title));
  let key = "";
  try {
    const prefix = `after-reading-${date}-`;
    const taken = (await composedLetterKeys()).filter((k) => k.startsWith(prefix)).length;
    /* a deleted draft leaves a gap in the count: step past any key still in use */
    let n = taken + 1;
    while (await isLetterKey(`${prefix}${n}`)) n++;
    key = `${prefix}${n}`;
    try {
      await createLetter({ key, title: words.subject, audience: "list" });
    } catch (err) {
      if (!(err instanceof Error && err.message.includes("already exists"))) throw err;
    }
    const have = await getLetterOverride(key);
    if (!have?.body) await saveLetterOverride(key, { subject: words.subject, body: words.body, audience: "members" });
  } catch (err) {
    await releaseOnce("after-reading", onceId);
    console.error("reading-week-drafts: could not make the recap draft:", err);
    return { outcome: "error", key };
  }
  if (auto) {
    /* the letter is saved in the room; now the existing list send. A send
       that throws leaves the saved letter as a draft for Love (the old
       behaviour), never a retry that could mail the list twice. */
    try {
      const saved = await getLetterOverride(key);
      const sentBody = saved?.body ?? words.body;
      const sentSubject = saved?.subject ?? words.subject;
      const r = await sendLetterToList({ key, subject: sentSubject, body: sentBody });
      await touchLetterMeta(key, { publish: true }).catch(() => {});
      await writeSeen(union);
      return { outcome: "sent", key, subject: sentSubject, body: sentBody, queued: r.queued };
    } catch (err) {
      console.error("reading-week-drafts: the automatic list send failed; the letter stays a draft:", err);
    }
  }
  /* the seen-set moves only now that the draft exists; if this write fails
     the once-key above stops a duplicate and the next tick catches up */
  await writeSeen(union);
  return { outcome: "drafted", key, ...words };
}

/** The tick's one call. Never throws; makes drafts, mails review copies,
 *  and (T-638) sends the replays catch-up letter to the list on its own. */
export async function draftReadingLetters(nowMs: number, opts: { force?: boolean } = {}): Promise<DraftStats> {
  const stats: DraftStats = { nextReading: "skipped", replay: "skipped", reviewSent: 0 };
  try {
    const r = await draftNextReadingLetter(nowMs, opts);
    stats.nextReading = r.outcome;
    if (r.key) stats.key = r.key;
    if ((r.outcome === "drafted" || r.outcome === "already") && r.key) {
      const saved = r.body ? { subject: r.subject ?? "", body: r.body } : await getLetterOverride(r.key);
      if (saved?.body) stats.reviewSent += await sendReviewCopy(r.key, saved.subject, saved.body);
    }
  } catch (err) {
    stats.nextReading = "error";
    console.error("reading-week-drafts: weekly draft failed:", err);
  }
  /* the recap half: its own guard, so it can neither change the weekly
     outcome nor fail the tick */
  try {
    const rr = await draftReplayLetter(nowMs, await getSiteConfig());
    stats.replay = rr.outcome;
    if (rr.outcome === "drafted" && rr.key && rr.body) stats.reviewSent += await sendReviewCopy(rr.key, rr.subject ?? "", rr.body);
    if (rr.outcome === "sent" && rr.key && rr.body) {
      stats.replayQueued = rr.queued ?? 0;
      stats.reviewSent += await sendReviewCopy(rr.key, rr.subject ?? "", rr.body, "sent");
    }
  } catch (err) {
    stats.replay = "error";
    console.error("reading-week-drafts: recap draft failed:", err);
  }
  return stats;
}
