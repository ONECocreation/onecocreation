import { NextResponse } from "next/server";
import {
  EDITABLE_LETTERS,
  LETTER_DEFAULTS,
  audienceOf,
  createLetter,
  getLetterMeta,
  getLetterOverride,
  isLetterKey,
  listLetterKeys,
  removeDraftLetter,
  AUTO_SLOTS,
  saveLetterOverride,
  touchLetterMeta,
  type LetterAudience,
  type LetterKey,
} from "@/lib/letters";
import { letterDeliverySummary } from "@/lib/letter-delivery";
import { hourlyCap } from "@/lib/mail";
import { subscriberSegments, subscribersConfigured, listSubscribers } from "@/lib/subscribers";
import { operatorFromCookieHeader } from "@/lib/operator-auth";
import { isPaidSegment, loadPaidAudience, paidGroupNote } from "@/lib/paid-letters";
import { effectiveAutoSlot } from "@/lib/reading-letters";
import { isMemberNamespace, loadMemberAudience, memberGroupNote } from "@/lib/member-letters";

export const dynamic = "force-dynamic";

function gate(request: Request): NextResponse | null {
  if (!operatorFromCookieHeader(request.headers.get("cookie"))) {
    return NextResponse.json({ ok: false }, { status: 401 });
  }
  return null;
}

/** The Letters room's whole state: seeded + composed letters, and the list's
 *  segments with LIVE counts derived from the records (TASK-131). */
export async function GET(request: Request) {
  const denied = gate(request);
  if (denied) return denied;
  const letters = [];
  const keys = await listLetterKeys();
  // One small history read per letter, all at once, instead of one after another.
  const deliveries = await Promise.all(keys.map((k) => letterDeliverySummary(k)));
  for (const [i, k] of keys.entries()) {
    const seeded = (EDITABLE_LETTERS as readonly string[]).includes(k);
    const o = await getLetterOverride(k);
    const meta = seeded ? null : await getLetterMeta(k);
    letters.push({
      key: k,
      delivery: deliveries[i],
      kind: seeded ? "seeded" : "composed",
      override: o,
      default: seeded ? (LETTER_DEFAULTS[k as LetterKey] ?? null) : null,
      audience: audienceOf(k, o),
      title: seeded ? null : (meta?.title ?? null),
      /* T-552: the room's Drafted group reads these (composed letters only) */
      createdAtMs: meta?.createdAtMs ?? null,
      updatedAtMs: meta?.updatedAtMs ?? null,
      draft: meta?.draft === true,
      reviewedAtMs: meta?.reviewedAtMs ?? null,
    });
  }
  let segments: {
    source: string;
    count: number;
    /** pac's ruling 2026-12-07: the paid-member groups ride beside the doors */
    group?: "paid" | "members";
    label?: string;
    note?: string;
    unavailable?: boolean;
  }[] = [];
  if (subscribersConfigured()) {
    const all = await listSubscribers();
    // a door named "paid:..." (the public sign-up takes any source word) would
    // shadow a paid group, so such a door is never offered as a segment
    const doors = (await subscriberSegments()).filter((s) => !isPaidSegment(s.source) && !isMemberNamespace(s.source));
    segments = [{ source: "all", count: all.length }, ...doors];
    // Love's groups (2026-12-10): All members and One-week pass holders,
    // live counts or an honest 0 with the reason (never "all")
    const members = await loadMemberAudience();
    for (const g of members.groups) {
      segments.push({
        source: g.id,
        count: members.available ? g.count : 0,
        group: "members",
        label: g.label,
        note: members.available ? memberGroupNote(g) : members.reason,
        ...(members.available ? {} : { unavailable: true }),
      });
    }
    // the paid groups: live counts, or an honest 0 with the reason (never "all")
    const paid = await loadPaidAudience();
    for (const g of paid.groups) {
      segments.push({
        source: g.id,
        count: paid.available ? g.count : 0,
        group: "paid",
        label: g.label,
        note: paid.available ? paidGroupNote(g) : paid.reason,
        ...(paid.available ? {} : { unavailable: true }),
      });
    }
  }
  return NextResponse.json({ ok: true, letters, segments, mailHourlyCap: hourlyCap() });
}

/** TASK-131: "New letter" — Love composes beyond the seeded set. */
export async function POST(request: Request) {
  const denied = gate(request);
  if (denied) return denied;
  const body = (await request.json().catch(() => null)) as {
    key?: string;
    title?: string;
    audience?: string;
  } | null;
  if (!body?.title || (body.audience !== "public" && body.audience !== "list")) {
    return NextResponse.json({ ok: false, reason: "title and audience (public | list) required" }, { status: 400 });
  }
  try {
    const out = await createLetter({ key: body.key, title: body.title, audience: body.audience });
    return NextResponse.json({ ok: true, ...out });
  } catch (err) {
    return NextResponse.json({ ok: false, reason: err instanceof Error ? err.message : "create failed" }, { status: 400 });
  }
}

export async function PUT(request: Request) {
  const denied = gate(request);
  if (denied) return denied;
  const body = (await request.json().catch(() => null)) as {
    key?: string;
    subject?: string;
    body?: string;
    audience?: string;
    reset?: boolean;
    /** T-552: the Publish press (clears Drafted for a composed letter) */
    publish?: boolean;
  } | null;
  // TASK-131: seeded keys AND Love's composed letters both save here
  if (!body?.key || !(await isLetterKey(body.key))) {
    return NextResponse.json({ ok: false, reason: "unknown letter" }, { status: 400 });
  }
  const k = body.key;
  if (body.reset) {
    await saveLetterOverride(k, null);
    return NextResponse.json({ ok: true, reset: true });
  }
  const audience: LetterAudience | undefined =
    body.audience === "public" || body.audience === "members" ? body.audience : undefined;
  // audience-only flip: merge onto the saved words (or the defaults)
  if (audience && !body.subject && !body.body) {
    const cur = (await getLetterOverride(k)) ?? LETTER_DEFAULTS[k as LetterKey];
    if (!cur) return NextResponse.json({ ok: false, reason: "no letter to flag yet" }, { status: 400 });
    await saveLetterOverride(k, { subject: cur.subject, body: cur.body, audience });
    return NextResponse.json({ ok: true, audience });
  }
  if (!body.subject?.trim() || !body.body?.trim()) {
    return NextResponse.json({ ok: false, reason: "subject and body required" }, { status: 400 });
  }
  const keepAudience = audience ?? (await getLetterOverride(k))?.audience;
  await saveLetterOverride(k, {
    subject: body.subject.trim(),
    body: body.body.trim(),
    ...(keepAudience ? { audience: keepAudience } : {}),
  });
  await touchLetterMeta(k, { publish: body.publish === true });
  return NextResponse.json({ ok: true });
}

/** Love's "Delete draft" press: a draft leaves the room (its words are kept
 *  aside, see removeDraftLetter). Body is the key only. A letter riding an
 *  automatic send (the sign-up confirmation, the reading-day letter) is
 *  refused: it must be moved off that slot first. */
export async function DELETE(request: Request) {
  const denied = gate(request);
  if (denied) return denied;
  const body = (await request.json().catch(() => null)) as { key?: string } | null;
  if (!body?.key || !(await isLetterKey(body.key))) {
    return NextResponse.json({ ok: false, reason: "unknown letter" }, { status: 400 });
  }
  for (const slot of AUTO_SLOTS) {
    if ((await effectiveAutoSlot(slot)) === body.key) {
      return NextResponse.json({ ok: false, reason: "this letter sends itself; pick another letter for that automatic send first" }, { status: 409 });
    }
  }
  try {
    await removeDraftLetter(body.key);
    return NextResponse.json({ ok: true, deleted: body.key });
  } catch (err) {
    return NextResponse.json({ ok: false, reason: err instanceof Error ? err.message : "delete failed" }, { status: 400 });
  }
}
