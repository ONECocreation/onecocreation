import { NextResponse } from "next/server";
import { operatorFromCookieHeader } from "@/lib/operator-auth";
import { roomBySlug } from "@/lib/class-archive";
import { playbackUrl, recordingsEnabled, recordingsForRoom } from "@/lib/recordings";

export const dynamic = "force-dynamic";

/**
 * WATCH ONE RECORDING, PRIVATELY (block 980,3xx; the desk's Recordings
 * shelf in /a/studio). Love presses Watch on a finished recording and gets
 * a fresh signed link for that one file, whether or not it is on a class.
 * Operator only. The file must be one of THIS room's filed recordings, so
 * the route cannot be used to sign a link for an arbitrary path. The link
 * is the same short-lived nginx secure_link a class page gets; it is made
 * here on demand and never stored.
 */
export async function GET(request: Request) {
  if (!operatorFromCookieHeader(request.headers.get("cookie"))) {
    return NextResponse.json({ ok: false, reason: "operator session required" }, { status: 401 });
  }
  if (!recordingsEnabled()) return NextResponse.json({ ok: false, reason: "Recordings are not switched on here." }, { status: 503 });
  const url = new URL(request.url);
  const room = url.searchParams.get("room") ?? "";
  const file = url.searchParams.get("file") ?? "";
  if (!roomBySlug(room)) return NextResponse.json({ ok: false, reason: "Unknown room." }, { status: 404 });
  let known = false;
  try {
    known = (await recordingsForRoom(room)).some((r) => r.file === file);
  } catch {
    return NextResponse.json({ ok: false, reason: "The recordings could not be read just now." }, { status: 503 });
  }
  if (!known) return NextResponse.json({ ok: false, reason: "That recording is not in this room." }, { status: 404 });
  const link = playbackUrl(file);
  if (!link) return NextResponse.json({ ok: false, reason: "No link could be made for that recording." }, { status: 500 });
  return NextResponse.json({ ok: true, url: link }, { headers: { "Cache-Control": "no-store" } });
}
