import { NextResponse } from "next/server";
import { operatorFromCookieHeader } from "@/lib/operator-auth";
import { blobStoreEnabled } from "@/lib/registry";
import {
  classArchiveConfigured,
  deleteClass,
  formFieldsFor,
  listClasses,
  memberRooms,
  roomBySlug,
  saveClass,
  slugOf,
} from "@/lib/class-archive";
import { sendBlocker } from "@/lib/class-replay-letter";
import type { ClassInput, SiteRecordingChoice } from "@/lib/class-archive-model";
import { recordingsEnabled, recordingsForRoom } from "@/lib/recordings";

export const dynamic = "force-dynamic";

/**
 * The class archive, operator side (/a/studio's "Classes & replays" card).
 * Operator only, same-origin writes (the materials route's two gates).
 * Members never read this route; they read the class page and the room
 * page, each behind the room's own door.
 */

function gate(request: Request): NextResponse | null {
  if (!operatorFromCookieHeader(request.headers.get("cookie"))) {
    return NextResponse.json({ ok: false, reason: "operator session required" }, { status: 401 });
  }
  if (!classArchiveConfigured()) {
    return NextResponse.json({ ok: false, reason: "The class archive isn't connected here." }, { status: 503 });
  }
  return null;
}

function sameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return true;
  try {
    return new URL(origin).host === request.headers.get("host");
  } catch {
    return false;
  }
}

/** Round 3: the room's finished site recordings, for the desk's "attach a
 *  site recording" picker. File names and times only; the signed link is
 *  made when a class is drawn, never here and never stored. Flag off, or
 *  the store unreadable = an empty list (the picker stays hidden). */
async function roomRecordings(slug: string): Promise<SiteRecordingChoice[]> {
  if (!recordingsEnabled()) return [];
  try {
    return (await recordingsForRoom(slug)).map((r) => ({ file: r.file, recordedAt: r.recordedAt, duration: r.duration, ...(r.classId ? { classId: r.classId } : {}) }));
  } catch {
    return [];
  }
}

export async function GET(request: Request) {
  const denied = gate(request);
  if (denied) return denied;
  const rooms = memberRooms().map((r) => ({ slug: slugOf(r), title: r.title, minTier: r.minTier }));
  const slug = new URL(request.url).searchParams.get("room") ?? rooms[0]?.slug ?? "";
  if (!roomBySlug(slug)) return NextResponse.json({ ok: false, reason: "Unknown room." }, { status: 404 });
  const now = Date.now();
  const classes = (await listClasses(slug)).map((c) => ({
    ...c,
    form: formFieldsFor(c),
    letterBlocker: sendBlocker(c, now),
  }));
  const recordings = await roomRecordings(slug);
  return NextResponse.json({ ok: true, room: slug, rooms, classes, recordings, recordingsOn: recordingsEnabled(), blobDirect: blobStoreEnabled(), now });
}

export async function POST(request: Request) {
  const denied = gate(request);
  if (denied) return denied;
  if (!sameOrigin(request)) return NextResponse.json({ ok: false, reason: "bad origin" }, { status: 403 });
  const body = (await request.json().catch(() => null)) as { room?: string; cls?: ClassInput } | null;
  if (!body?.room || !body.cls) return NextResponse.json({ ok: false, reason: "room and class required" }, { status: 400 });
  try {
    const r = await saveClass(body.room, body.cls);
    if (!r.ok) return NextResponse.json(r, { status: 400 });
    return NextResponse.json({ ok: true, cls: { ...r.cls, form: formFieldsFor(r.cls), letterBlocker: sendBlocker(r.cls, Date.now()) } });
  } catch {
    return NextResponse.json({ ok: false, reason: "Not saved. The archive could not be written just now." }, { status: 503 });
  }
}

export async function DELETE(request: Request) {
  const denied = gate(request);
  if (denied) return denied;
  if (!sameOrigin(request)) return NextResponse.json({ ok: false, reason: "bad origin" }, { status: 403 });
  const url = new URL(request.url);
  const room = url.searchParams.get("room") ?? "";
  const id = url.searchParams.get("id") ?? "";
  if (!roomBySlug(room) || !id) return NextResponse.json({ ok: false, reason: "room and id required" }, { status: 400 });
  try {
    return NextResponse.json({ ok: await deleteClass(room, id) });
  } catch {
    return NextResponse.json({ ok: false, reason: "Not removed. The archive could not be written just now." }, { status: 503 });
  }
}
