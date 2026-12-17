import { TIERS, RANK_OF, isTier, type Tier } from "./entitlement";
import { listRecords, subscriptionsEnabled, type SubRecord, type SubStatus } from "./subscriptions";
import { storeUnavailable } from "./sub-kv";
import { emailForSubject } from "./member-tier";
import { listActiveSubscribers } from "./subscribers";

/**
 * PAID-MEMBER LETTER GROUPS (pac's ruling, 2026-12-07): Love can mail her
 * paying members from the Letters room, all of them or one tier at a time.
 *
 * THE PAID RULE, in one place (change it here and nowhere else):
 *   A monthly membership (the Square-backed record in lib/subscriptions.ts)
 *   counts as PAID when its status is
 *     - "active"      — Square says it is running; counted as is;
 *     - "past_due"    — a payment was missed, counted ONLY while the grace
 *                       window is still open (expiresAtMs = paid-through +
 *                       GRACE_MS is still in the future);
 *     - "cancelling"  — she asked to stop, counted ONLY while the time she
 *                       already paid for runs (expiresAtMs in the future).
 *   Never counted: "pending", "canceled", "paused", "refunded".
 *   One-time package purchases from the order book are NOT counted: only
 *   monthly memberships make a paid member here.
 *
 * TIER GROUPS are each member's CURRENT tier only (an Evening Star member is
 * in Evening Star, not also in Observer). A plan change waiting for the next
 * billing date (pendingSwap) does not move her yet.
 *
 * WHO ACTUALLY RECEIVES IT: a paid member is mailed only when
 *   1. one of her linked sign-ins is an email (emailForSubject), and
 *   2. that email is on the letters list and has not unsubscribed
 *      (listActiveSubscribers: in the index, not opted out).
 * Key-only (nostr) members and members off the list are counted and shown
 * as skipped, never mailed. Every queued copy still carries the send-time
 * "subscribed" guard (lib/list-send.ts), so a member who unsubscribes while
 * the letter waits is dropped exactly as on every other list send.
 *
 * If memberships are switched off, or their store cannot be read, the paid
 * groups say so with a count of 0 and the send route refuses them. They
 * NEVER fall back to the whole list.
 */

export const PAID_STATUSES: readonly SubStatus[] = ["active", "past_due", "cancelling"];

export const PAID_ALL = "paid:all";
export type PaidSegmentId = typeof PAID_ALL | `paid:${Tier}`;

const TIER_ORDER = (Object.keys(TIERS) as Tier[]).sort((a, b) => RANK_OF[a] - RANK_OF[b]);

export function isPaidSegment(source: unknown): source is string {
  return typeof source === "string" && source.startsWith("paid:");
}

/** A known paid group id, or null (an unknown "paid:x" is refused, never guessed). */
export function parsePaidSegment(source: string): { tier: Tier | null } | null {
  if (source === PAID_ALL) return { tier: null };
  const t = source.slice("paid:".length);
  return source.startsWith("paid:") && isTier(t) ? { tier: t } : null;
}

export function paidSegmentLabel(id: string): string {
  if (id === PAID_ALL) return "All paid members";
  const p = parsePaidSegment(id);
  return p?.tier ? `${TIERS[p.tier].name} members` : id;
}

/** The paid rule itself. Pure. */
export function isPaidRecord(rec: Pick<SubRecord, "status" | "expiresAtMs">, now: number): boolean {
  if (!PAID_STATUSES.includes(rec.status)) return false;
  if (rec.status === "active") return true;
  return (rec.expiresAtMs ?? 0) > now;
}

export interface PaidGroupCount {
  id: PaidSegmentId;
  label: string;
  /** who the letter would go to: paid, has an email, on the list */
  count: number;
  /** paid, but only a key sign-in: no address to mail */
  noEmail: number;
  /** paid with an email, but not on the letters list or unsubscribed */
  notListed: number;
}

export type PaidAudience =
  | {
      available: true;
      groups: PaidGroupCount[];
      /** recipients per group id; emails stay in memory, never logged */
      recipients: Record<string, string[]>;
      /** every paid member's email, on the list or not (the All members
       *  group in member-letters.ts unions these, then applies the list) */
      paidEmails?: string[];
      /** paid members with a key sign-in only (no email to mail) */
      keyOnly?: number;
    }
  | { available: false; reason: string; groups: PaidGroupCount[] };

function emptyGroups(): PaidGroupCount[] {
  return [PAID_ALL as PaidSegmentId, ...TIER_ORDER.map((t) => `paid:${t}` as PaidSegmentId)].map((id) => ({
    id,
    label: paidSegmentLabel(id),
    count: 0,
    noEmail: 0,
    notListed: 0,
  }));
}

/**
 * Builds the groups from the membership records. Pure except `emailFor`
 * (handed in so tests need no vault). `listed` = lowercase emails on the
 * letters list and not opted out.
 */
export async function buildPaidAudience(input: {
  records: SubRecord[];
  now: number;
  emailFor: (subject: string) => Promise<string | null>;
  listed: Set<string>;
}): Promise<Extract<PaidAudience, { available: true }>> {
  // one current paid record per member subject: the newest paid one
  const bySubject = new Map<string, SubRecord>();
  for (const rec of [...input.records].sort((a, b) => b.createdAtMs - a.createdAtMs)) {
    if (!isTier(rec.tier) || !isPaidRecord(rec, input.now)) continue;
    if (!bySubject.has(rec.subject)) bySubject.set(rec.subject, rec);
  }

  // one person per email (linked sign-ins can each hold a record): the highest tier stands
  const byEmail = new Map<string, Tier>();
  const noEmailTiers: Tier[] = [];
  for (const [subject, rec] of bySubject) {
    const email = (await input.emailFor(subject))?.toLowerCase() ?? null;
    if (!email) {
      noEmailTiers.push(rec.tier);
      continue;
    }
    const prev = byEmail.get(email);
    if (!prev || RANK_OF[rec.tier] > RANK_OF[prev]) byEmail.set(email, rec.tier);
  }

  const groups = emptyGroups();
  const recipients: Record<string, string[]> = Object.fromEntries(groups.map((g) => [g.id, [] as string[]]));
  const bump = (id: string, field: "count" | "noEmail" | "notListed") => {
    const g = groups.find((x) => x.id === id);
    if (g) g[field] += 1;
  };
  for (const tier of noEmailTiers) {
    bump(PAID_ALL, "noEmail");
    bump(`paid:${tier}`, "noEmail");
  }
  for (const [email, tier] of [...byEmail.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    if (!input.listed.has(email)) {
      bump(PAID_ALL, "notListed");
      bump(`paid:${tier}`, "notListed");
      continue;
    }
    bump(PAID_ALL, "count");
    bump(`paid:${tier}`, "count");
    recipients[PAID_ALL].push(email);
    recipients[`paid:${tier}`].push(email);
  }
  return { available: true, groups, recipients, paidEmails: [...byEmail.keys()].sort(), keyOnly: noEmailTiers.length };
}

/** The live audience: gates first, then the records. Never throws. */
export async function loadPaidAudience(now: number = Date.now()): Promise<PaidAudience> {
  if (!(await subscriptionsEnabled())) {
    return { available: false, reason: "Memberships are switched off, so there is no paid list to read.", groups: emptyGroups() };
  }
  if (storeUnavailable()) {
    return { available: false, reason: "The membership store is not connected here.", groups: emptyGroups() };
  }
  try {
    const [records, active] = await Promise.all([listRecords(), listActiveSubscribers()]);
    const listed = new Set(active.map((r) => r.email.toLowerCase()));
    return await buildPaidAudience({ records, now, emailFor: emailForSubject, listed });
  } catch {
    console.error("paid letter groups: the membership store could not be read");
    return { available: false, reason: "The membership store could not be read just now.", groups: emptyGroups() };
  }
}

/** The picker's words under a paid group: who is left out, and why. */
export function paidGroupNote(g: Pick<PaidGroupCount, "noEmail" | "notListed">): string | undefined {
  const parts: string[] = [];
  if (g.noEmail > 0) parts.push(`${g.noEmail} signed in with a key only (no email), skipped`);
  if (g.notListed > 0) parts.push(`${g.notListed} not on the letters list or unsubscribed, skipped`);
  return parts.length ? parts.join(" · ") : undefined;
}
