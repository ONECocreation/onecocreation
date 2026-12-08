import { createLetter, getLetterOverride, isLetterKey, letterHtml, saveLetterOverride, touchLetterMeta } from "@/lib/letters";
import { listActiveSubscribers, siteBase, subscribersConfigured, unsubscribeUrl } from "@/lib/subscribers";
import { loadPaidAudience } from "@/lib/paid-letters";
import { queueTestCopy } from "@/lib/test-send";
import { sendLetterToList } from "@/lib/list-send";
import { hourlyCap } from "@/lib/mail";
import { READING_COVER_SRC } from "@/lib/reading-cover";
import { LOVE_SIGN_OFF } from "@/lib/reading-week-drafts";
import { TIERS, type Tier } from "@/lib/entitlement";
import type { MatrixRoom } from "@/lib/matrix-rooms";
import {
  classHasStarted,
  replayLetterGroups,
  replayLetterKey,
  replayLetterRecipients,
  replayLetterWords,
  type ClassRecord,
} from "@/lib/class-archive-model";
import { setLetterState, slugOf } from "@/lib/class-archive";

/**
 * "MISSED IT? WATCH THE REPLAY" (pac, 2026-12-08: "YES: after a class ends,
 * email the members a 'Missed it? Watch the replay' link"). NEVER
 * AUTOMATIC: Love presses it in the admin, in three steps on one card:
 *
 *   1. Preview  - the draft words rendered exactly as the mail will look.
 *   2. Test     - the letter is made in the Letters room (a composed
 *                 letter, Love's to edit there) and ONE test copy goes to
 *                 the address she types (lib/test-send.ts, the same queue).
 *   3. Send     - only after a test copy, only once per class, only when a
 *                 replay is attached and the class's time has passed, and
 *                 only with the exact headcount she was shown (the
 *                 /a/letters send route's typed-count rule). The copies go
 *                 through sendLetterToList (lib/list-send.ts): the one
 *                 queue, the "subscribed" unsubscribe guard on every copy,
 *                 the hourly cap, the send record.
 *
 * WHO (replayLetterGroups): the room's own paid tier group and every tier
 * above it (lib/paid-letters.ts, #211's groups: paid, has an email, on the
 * list, not unsubscribed). The Heart Field is free, so it goes to the whole
 * active letters list. When memberships can't be read the send is REFUSED,
 * never widened to the list (the paid-letters rule).
 */

/* Love's own cover, the replays catch-up letter's hero too. (YouTube's
   4:3 poster frame letterboxes a 16:9 video with black bars in mail.) A
   site path: the mail shell makes it absolute (lib/mail.ts abs()). */
export function replayHeroUrl(): string {
  return READING_COVER_SRC;
}

export function draftWords(cls: ClassRecord, room: MatrixRoom): { subject: string; body: string } {
  return replayLetterWords({
    title: cls.title,
    roomTitle: room.title,
    roomSlug: slugOf(room),
    classId: cls.id,
    startsAtMs: cls.startsAtMs,
    tz: cls.tz,
    description: cls.description,
    heroUrl: replayHeroUrl(),
    signOff: LOVE_SIGN_OFF,
  });
}

/** What the card shows under the button: who, how many, and why not. */
export interface ReplayAudience {
  available: boolean;
  reason?: string;
  /** "Observer and Evening Star members" / "Everyone on the letters list" */
  label: string;
  recipients: string[];
}

export function audienceLabel(minTier: Tier | "all"): string {
  const g = replayLetterGroups(minTier);
  if (g.list) return "Everyone on the letters list (the Heart Field is open to every member)";
  const names = g.paidGroups.map((id) => TIERS[id.slice(5) as Tier].name);
  const joined = names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names[0];
  return `${joined} members`;
}

export async function loadReplayAudience(room: MatrixRoom): Promise<ReplayAudience> {
  const label = audienceLabel(room.minTier);
  const g = replayLetterGroups(room.minTier);
  if (!subscribersConfigured()) return { available: false, reason: "The letters list isn't connected here.", label, recipients: [] };
  try {
    if (g.list) {
      const list = (await listActiveSubscribers()).map((r) => r.email);
      return { available: true, label, recipients: replayLetterRecipients(room.minTier, { list, paid: {} }) };
    }
    const paid = await loadPaidAudience();
    if (!paid.available) return { available: false, reason: paid.reason, label, recipients: [] };
    return { available: true, label, recipients: replayLetterRecipients(room.minTier, { list: [], paid: paid.recipients }) };
  } catch {
    return { available: false, reason: "The list could not be read just now.", label, recipients: [] };
  }
}

/** Why the Send button is not ready, in words; null = ready. */
export function sendBlocker(cls: ClassRecord, nowMs: number): string | null {
  if (!cls.video) return "Add the replay video first.";
  if (!classHasStarted(cls, nowMs)) return "The class hasn't happened yet.";
  if (cls.letter?.sentAtMs) return "The replay letter already went out for this class.";
  if (!cls.letter?.testedAtMs) return "Send yourself a test copy first.";
  return null;
}

/** Make (or find) the composed letter. Love's edits in the Letters room
 *  win: an existing body is never overwritten. */
export async function ensureReplayLetter(cls: ClassRecord, room: MatrixRoom): Promise<{ key: string; subject: string; body: string }> {
  const key = cls.letter?.key ?? replayLetterKey(slugOf(room), cls.id);
  const words = draftWords(cls, room);
  if (!(await isLetterKey(key))) {
    try {
      await createLetter({ key, title: words.subject, audience: "list" });
    } catch (err) {
      if (!(err instanceof Error && err.message.includes("already exists"))) throw err;
    }
  }
  const have = await getLetterOverride(key);
  if (!have?.body?.trim()) {
    await saveLetterOverride(key, { subject: words.subject, body: words.body, audience: "members" });
    return { key, ...words };
  }
  return { key, subject: have.subject, body: have.body };
}

export function previewHtml(body: string): string {
  return letterHtml(body, { unsubscribeUrl: `${siteBase()}/api/unsubscribe` });
}

export async function sendReplayTest(cls: ClassRecord, room: MatrixRoom, to: string) {
  const letter = await ensureReplayLetter(cls, room);
  const queued = await queueTestCopy({
    key: letter.key,
    subject: letter.subject,
    to,
    html: letterHtml(letter.body, { unsubscribeUrl: unsubscribeUrl(to) }),
  });
  await setLetterState(slugOf(room), cls.id, { key: letter.key, testedAtMs: Date.now(), testedTo: to });
  return { ...queued, key: letter.key };
}

export async function sendReplayLetter(cls: ClassRecord, room: MatrixRoom, recipients: string[]) {
  const letter = await ensureReplayLetter(cls, room);
  const sent = await sendLetterToList({ key: letter.key, subject: letter.subject, body: letter.body, source: `replay:${slugOf(room)}`, list: recipients });
  await touchLetterMeta(letter.key, { publish: true }).catch(() => {});
  await setLetterState(slugOf(room), cls.id, { key: letter.key, sentAtMs: Date.now(), sentCount: sent.queued });
  const cap = hourlyCap();
  return {
    sendId: sent.sendId,
    queued: sent.queued,
    hourlyCap: cap,
    estimatedFinish: sent.queued > cap ? new Date(sent.atMs + Math.ceil(sent.queued / cap) * 3_600_000).toISOString() : undefined,
  };
}
