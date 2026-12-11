import { liveGrant, listEntitlements, entitlementsConfigured, type Entitlement, type Tier } from "./entitlement";
import { listActiveSubscribers, type SubscriberRecord } from "./subscribers";
import { signedInEmails } from "./email-auth";
import { emailForSubject } from "./member-tier";
import { getOrder, listItems } from "./store";
import { loadPaidAudience } from "./paid-letters";
import { subscriptionsEnabled } from "./subscriptions";
import { storeUnavailable } from "./sub-kv";

/**
 * LOVE'S LETTER GROUPS (her notes 2026-12-08, her answers 2026-12-10):
 * beside "Public" (the whole list) and the paid groups of #211, two more:
 *
 *   ALL MEMBERS: every soul who is a member of the site in ANY way. Love's
 *   answer: it INCLUDES the free Heart Field sign-ins. One person per email.
 *   A person is a member when ANY of these records says so:
 *     1. FREE SIGN-IN: the email signed in with the email door at least once
 *        (the first-sign-in marker `auth:email:welcomed:<email>`, written by
 *        /api/auth/email/verify and never cleared), OR the list record came
 *        in through a member door (source "welcome" = first door was the
 *        sign-in, "welcome-link" = a key member linked this email);
 *     2. PASS OR TIER HOLDER: a LIVE grant in the entitlement store (a
 *        one-week pass, a 30-day tier term, a monthly membership's grant;
 *        revoked or lapsed grants do not count; a lapsed pass with a live
 *        membership under it counts as that membership). The email is the
 *        grant's own email sign-in, else the email linked to the sign-in on
 *        the order that paid for it, else the order's contact email;
 *     3. PAID MONTHLY MEMBER: #211's paid rule (paid-letters.ts).
 *   Not members: people who only joined the list (footer, meditation,
 *   reading sign-up) and never signed in; one-time store buyers with no
 *   tier or pass.
 *
 *   ONE-WEEK PASS HOLDERS: a LIVE grant whose paying order holds a taster
 *   package line (a store item with `entitlementDays`, the $11 / $22
 *   one-week passes) for the very tier the grant gives. Once the pass's
 *   days run out the person leaves this group on her own.
 *
 * WHO ACTUALLY RECEIVES IT (the #211 rule, unchanged): the email must be on
 * the letters list and not unsubscribed. Members with no email (key sign-in
 * only) and members off the list are counted and named as skipped, never
 * mailed; every queued copy still carries the send-time "subscribed" guard.
 *
 * UNREADABLE = REFUSED: if the entitlement store, the order book, the
 * sign-in markers or (when memberships are switched on) the membership
 * store cannot be read, both groups show 0 with the reason and the send
 * route refuses them. They NEVER fall back to the whole list.
 *
 * Known gap (said plainly in the PR): a key-only member who never linked an
 * email has no address, so she is counted as skipped, never mailed.
 */

export const MEMBERS_ALL = "members:all";
export const MEMBERS_PASS = "members:pass";
export type MemberSegmentId = typeof MEMBERS_ALL | typeof MEMBERS_PASS;

/** list sources that only a member door writes (see the rule above) */
export const MEMBER_SIGNIN_SOURCES: readonly string[] = ["welcome", "welcome-link"];

export function isMemberSegment(source: unknown): source is MemberSegmentId {
  return source === MEMBERS_ALL || source === MEMBERS_PASS;
}

/** anything under "members:" is this module's, so a sign-up door with that name is never offered */
export function isMemberNamespace(source: unknown): boolean {
  return typeof source === "string" && source.startsWith("members:");
}

export function memberSegmentLabel(id: string): string {
  if (id === MEMBERS_ALL) return "All members";
  if (id === MEMBERS_PASS) return "One-week pass holders";
  return id;
}

export interface MemberGroupCount {
  id: MemberSegmentId;
  label: string;
  /** who the letter would go to: a member, has an email, on the list */
  count: number;
  /** members with only a key sign-in: no address */
  noEmail: number;
  /** members with an email that is not on the letters list or unsubscribed */
  notListed: number;
  /** All members only: how the people on the list are made up */
  mix?: { free: number; pass: number; paid: number };
}

export type MemberAudience =
  | { available: true; groups: MemberGroupCount[]; recipients: Record<string, string[]> }
  | { available: false; reason: string; groups: MemberGroupCount[] };

function emptyGroups(): MemberGroupCount[] {
  return [MEMBERS_ALL, MEMBERS_PASS].map((id) => ({ id: id as MemberSegmentId, label: memberSegmentLabel(id), count: 0, noEmail: 0, notListed: 0 }));
}

type OrderLike = { entitlementSubject?: string; contact?: { email?: string }; lineItems: { itemId: string }[] };
type ItemLike = { kind: string; entitlementTier?: string; entitlementDays?: number };

/** a taster package line (the one-week passes), for this tier */
export function isTasterItemFor(item: ItemLike | null, tier: Tier): boolean {
  return !!item && item.kind === "package" && (item.entitlementDays ?? 0) > 0 && item.entitlementTier === tier;
}

/**
 * Builds both groups. Pure except the three lookups handed in (so tests
 * need no vault). `listed` = the active list records (in the index, not
 * opted out). Emails stay in memory, never logged.
 */
export async function buildMemberAudience(input: {
  listed: SubscriberRecord[];
  /** emails (lowercase) with the first-sign-in marker */
  signedIn: Set<string>;
  grants: Entitlement[];
  /** every paid monthly member's email (paid-letters.ts), on the list or not */
  paidEmails: string[];
  /** paid monthly members with a key sign-in only */
  paidKeyOnly: number;
  now: number;
  orderFor: (id: string) => Promise<OrderLike | null>;
  itemFor: (id: string) => Promise<ItemLike | null>;
  emailFor: (subject: string) => Promise<string | null>;
}): Promise<Extract<MemberAudience, { available: true }>> {
  const listed = new Set(input.listed.map((r) => r.email.toLowerCase()));

  const free = new Set<string>();
  for (const r of input.listed) {
    const e = r.email.toLowerCase();
    if (input.signedIn.has(e) || MEMBER_SIGNIN_SOURCES.includes(r.source)) free.add(e);
  }
  // a marker for an email that is no longer on the list still makes a member (counted as skipped)
  for (const e of input.signedIn) free.add(e.toLowerCase());

  const granted = new Set<string>();
  const passes = new Set<string>();
  let grantNoEmail = 0;
  let passNoEmail = 0;
  for (const rec of input.grants) {
    const live = liveGrant(rec, input.now);
    if (!live) continue;
    const order = await input.orderFor(live.orderId);
    let pass = false;
    for (const li of order?.lineItems ?? []) {
      if (isTasterItemFor(await input.itemFor(li.itemId), live.tier)) {
        pass = true;
        break;
      }
    }
    const subject = rec.npub.endsWith("@email") ? rec.npub : order?.entitlementSubject;
    const email = ((subject ? await input.emailFor(subject) : null) ?? order?.contact?.email ?? null)?.toLowerCase() ?? null;
    if (!email) {
      grantNoEmail += 1;
      if (pass) passNoEmail += 1;
      continue;
    }
    granted.add(email);
    if (pass) passes.add(email);
  }
  const paid = new Set(input.paidEmails.map((e) => e.toLowerCase()));

  const everyone = new Set([...free, ...granted, ...paid]);
  const groups = emptyGroups();
  const [all, pass] = groups;
  const recipients: Record<string, string[]> = { [MEMBERS_ALL]: [], [MEMBERS_PASS]: [] };
  const mix = { free: 0, pass: 0, paid: 0 };
  for (const e of [...everyone].sort()) {
    if (!listed.has(e)) {
      all.notListed += 1;
      continue;
    }
    all.count += 1;
    recipients[MEMBERS_ALL].push(e);
    if (paid.has(e)) mix.paid += 1;
    else if (granted.has(e)) mix.pass += 1;
    else mix.free += 1;
  }
  all.noEmail = grantNoEmail + input.paidKeyOnly;
  all.mix = mix;
  for (const e of [...passes].sort()) {
    if (!listed.has(e)) {
      pass.notListed += 1;
      continue;
    }
    pass.count += 1;
    recipients[MEMBERS_PASS].push(e);
  }
  pass.noEmail = passNoEmail;
  return { available: true, groups, recipients };
}

/** The live audience: every store read, or an honest refusal. Never throws. */
export async function loadMemberAudience(now: number = Date.now()): Promise<MemberAudience> {
  if (!entitlementsConfigured()) {
    return { available: false, reason: "The members store is not connected here.", groups: emptyGroups() };
  }
  try {
    const subsOn = await subscriptionsEnabled();
    if (subsOn && storeUnavailable()) {
      return { available: false, reason: "The membership store is not connected here.", groups: emptyGroups() };
    }
    const [listed, grants, paid] = await Promise.all([
      listActiveSubscribers(),
      listEntitlements(),
      subsOn ? loadPaidAudience(now) : Promise.resolve(null),
    ]);
    if (paid && !paid.available) return { available: false, reason: paid.reason, groups: emptyGroups() };
    const signedIn = await signedInEmails(listed.map((r) => r.email));
    // the catalog is read once (a hidden pass item still names a pass)
    const items = new Map((await listItems({ includeHidden: true })).map((i) => [i.id, i]));
    return await buildMemberAudience({
      listed,
      signedIn,
      grants,
      paidEmails: paid?.available ? (paid.paidEmails ?? []) : [],
      paidKeyOnly: paid?.available ? (paid.keyOnly ?? 0) : 0,
      now,
      orderFor: getOrder,
      itemFor: async (id) => items.get(id) ?? null,
      emailFor: emailForSubject,
    });
  } catch {
    console.error("member letter groups: a members record could not be read");
    return { available: false, reason: "The members records could not be read just now.", groups: emptyGroups() };
  }
}

/** The picker's words under a member group: who is in it, who is left out and why. */
export function memberGroupNote(g: Pick<MemberGroupCount, "noEmail" | "notListed" | "mix">): string | undefined {
  const parts: string[] = [];
  if (g.mix) parts.push(`${g.mix.free} free sign-ins, ${g.mix.pass} pass or tier holders, ${g.mix.paid} paid monthly`);
  if (g.noEmail > 0) parts.push(`${g.noEmail} signed in with a key only (no email), skipped`);
  if (g.notListed > 0) parts.push(`${g.notListed} not on the letters list or unsubscribed, skipped`);
  return parts.length ? parts.join(" · ") : undefined;
}
