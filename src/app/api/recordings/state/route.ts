import { NextResponse } from "next/server";
import { operatorFromCookieHeader } from "@/lib/operator-auth";
import { getLive, recordingsEnabled, ROOM_SLUG_RE, setLive } from "@/lib/recordings";

export const dynamic = "force-dynamic";

/**
 * /api/recordings/state?room=<slug> (block 979,318): is this room being
 * recorded right now? Read by every room page (the red ● Recording line,
 * a consent notice for people not yet in the call); written by Love's
 * Record/Stop button. Jitsi's own recordingStatusChanged event drives the
 * line for people already in the call; this is the page-wide echo.
 * GET is public and says only on/off. POST is operator-only.
 * Flag off: GET answers {enabled:false,on:false}; POST answers 503.
 */
export async function GET(request: Request) {
  const slug = new URL(request.url).searchParams.get("room") ?? "";
  if (!ROOM_SLUG_RE.test(slug)) return NextResponse.json({ error: "room" }, { status: 400 });
  if (!recordingsEnabled()) return NextResponse.json({ enabled: false, on: false });
  const live = await getLive(slug);
  return NextResponse.json({ enabled: true, on: live.on, sinceMs: live.sinceMs }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request) {
  if (!recordingsEnabled()) return NextResponse.json({ error: "recordings are off" }, { status: 503 });
  if (!operatorFromCookieHeader(request.headers.get("cookie"))) return NextResponse.json({ error: "operator only" }, { status: 403 });
  let body: { room?: unknown; on?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "json" }, { status: 400 });
  }
  if (typeof body.room !== "string" || !ROOM_SLUG_RE.test(body.room) || typeof body.on !== "boolean") {
    return NextResponse.json({ error: "room/on" }, { status: 400 });
  }
  const live = await setLive(body.room, body.on);
  return NextResponse.json({ enabled: true, on: live.on, sinceMs: live.sinceMs });
}
