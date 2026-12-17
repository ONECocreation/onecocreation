import { NextResponse } from "next/server";
import { fileRecording, parseIngest, recordingsEnabled, spendNonce, verifyIngest } from "@/lib/recordings";

export const dynamic = "force-dynamic";

/**
 * POST /api/recordings/ingest (block 979,318): red-hawk tells the site a
 * Jibri recording is finished and filed. Sender: the Admiral kit's
 * oc-recordings.py (briefings/vps-scripts/jibri-979318/files/).
 * 503 while the feature flag is off (any of the three env vars missing), so
 * the box keeps the message in its outbox and retries later.
 * 401 bad/stale/missing signature · 409 replay or already filed (the box
 * counts 409 as delivered) · 400 malformed · 202 test ping · 200 filed.
 */
export async function POST(request: Request) {
  if (!recordingsEnabled()) return NextResponse.json({ error: "recordings are off" }, { status: 503 });
  const raw = await request.text();
  if (raw.length > 8192) return NextResponse.json({ error: "too large" }, { status: 413 });
  const sig = request.headers.get("x-oc-signature");
  const check = verifyIngest(
    process.env.RECORDINGS_INGEST_SECRET!,
    raw,
    request.headers.get("x-oc-timestamp"),
    sig,
    Math.floor(Date.now() / 1000),
  );
  if (!check.ok) return NextResponse.json({ error: check.reason }, { status: check.status });
  const payload = parseIngest(raw);
  if (!payload) return NextResponse.json({ error: "malformed" }, { status: 400 });
  if (!(await spendNonce(sig!))) return NextResponse.json({ error: "replay" }, { status: 409 });
  if (payload.test) return NextResponse.json({ ok: true, test: true }, { status: 202 });
  const result = await fileRecording(payload);
  if (result === "duplicate") return NextResponse.json({ ok: true, duplicate: true }, { status: 409 });
  return NextResponse.json({ ok: true }, { status: 200 });
}
