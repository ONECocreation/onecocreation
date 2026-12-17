import crypto from "crypto";
import { NextResponse } from "next/server";
import { operatorFromCookieHeader } from "@/lib/operator-auth";
import { onceWithin } from "@/lib/mail";
import { subscribersConfigured } from "@/lib/subscribers";
import { getClass, roomBySlug } from "@/lib/class-archive";
import {
  draftWords,
  ensureReplayLetter,
  loadReplayAudience,
  previewHtml,
  sendBlocker,
  sendReplayLetter,
  sendReplayTest,
} from "@/lib/class-replay-letter";
import { getLetterOverride } from "@/lib/letters";
import { replayLetterKey } from "@/lib/class-archive-model";

export const dynamic = "force-dynamic";

/**
 * The replay letter's three presses (lib/class-replay-letter.ts):
 *   preview - the words (Love's saved version once the letter exists, else
 *             the draft) rendered as the mail, plus who it would go to;
 *   test    - one [test] copy to the address typed;
 *   send    - the members, once, after a test copy, with the exact count.
 * Operator only, same-origin. Nothing here ever sends on its own.
 */

function sameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return true;
  try {
    return new URL(origin).host === request.headers.get("host");
  } catch {
    return false;
  }
}

const EMAIL_RE = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/;

export async function POST(request: Request) {
  if (!operatorFromCookieHeader(request.headers.get("cookie"))) {
    return NextResponse.json({ ok: false, reason: "operator session required" }, { status: 401 });
  }
  if (!sameOrigin(request)) return NextResponse.json({ ok: false, reason: "bad origin" }, { status: 403 });
  const body = (await request.json().catch(() => null)) as {
    room?: string;
    id?: string;
    action?: string;
    to?: string;
    confirm?: number;
  } | null;
  const room = body?.room ? roomBySlug(body.room) : null;
  if (!room || !body?.id) return NextResponse.json({ ok: false, reason: "room and class required" }, { status: 400 });
  const cls = await getClass(body.room!, body.id);
  if (!cls) return NextResponse.json({ ok: false, reason: "That class is gone. Reload the page." }, { status: 404 });
  const now = Date.now();

  if (body.action === "preview") {
    const key = cls.letter?.key ?? replayLetterKey(body.room!, cls.id);
    const saved = await getLetterOverride(key).catch(() => null);
    const words = saved?.body?.trim() ? { subject: saved.subject, body: saved.body } : draftWords(cls, room);
    const audience = await loadReplayAudience(room);
    return NextResponse.json({
      ok: true,
      key,
      edited: !!saved?.body?.trim(),
      subject: words.subject,
      html: previewHtml(words.body),
      audience: { available: audience.available, reason: audience.reason, label: audience.label, count: audience.recipients.length },
      blocker: sendBlocker(cls, now),
      letter: cls.letter ?? null,
    });
  }

  if (!subscribersConfigured()) {
    return NextResponse.json({ ok: false, reason: "Not sent. The letters list isn't connected here." }, { status: 503 });
  }

  if (body.action === "draft") {
    const l = await ensureReplayLetter(cls, room);
    return NextResponse.json({ ok: true, key: l.key });
  }

  if (body.action === "test") {
    const to = String(body.to ?? "").trim();
    if (!EMAIL_RE.test(to)) return NextResponse.json({ ok: false, reason: "Type the address for the test copy." }, { status: 400 });
    if (!cls.video) return NextResponse.json({ ok: false, reason: "Add the replay video first." }, { status: 409 });
    const r = await sendReplayTest(cls, room, to);
    return NextResponse.json({ ok: true, test: true, to, key: r.key });
  }

  if (body.action === "send") {
    const blocker = sendBlocker(cls, now);
    if (blocker) return NextResponse.json({ ok: false, reason: blocker }, { status: 409 });
    /* one press, one send (the letters route's 4s seam) */
    const dedupe = crypto.createHash("sha256").update(`replay-letter:${body.room}:${cls.id}`).digest("hex");
    if (!(await onceWithin(dedupe, 4000))) return NextResponse.json({ ok: false, reason: "already sending, one moment" }, { status: 429 });
    const audience = await loadReplayAudience(room);
    if (!audience.available) return NextResponse.json({ ok: false, reason: `Not sent. ${audience.reason ?? ""}`.trim() }, { status: 503 });
    if (audience.recipients.length === 0) {
      return NextResponse.json({ ok: false, reason: "Nobody in this group can receive a letter right now.", expected: 0 }, { status: 409 });
    }
    if (body.confirm !== audience.recipients.length) {
      return NextResponse.json({ ok: false, reason: "The count changed. Check the number and press again.", expected: audience.recipients.length }, { status: 409 });
    }
    const r = await sendReplayLetter(cls, room, audience.recipients);
    return NextResponse.json({ ok: true, ...r });
  }

  return NextResponse.json({ ok: false, reason: "unknown action" }, { status: 400 });
}
