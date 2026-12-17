"use client";

import { useEffect, useState } from "react";
import {
  commandRecording,
  indicatorOn,
  recordControlModel,
  subscribeRecording,
  type RecordingSignal,
} from "@/lib/recording-bus";

/**
 * The red ● Recording line + Love's Record / Stop (block 979,318).
 * Mounted ONLY while the recordings flag is on (all three RECORDINGS_* env
 * vars exist), so with the flag off neither part ever renders.
 *
 * Two parts of one control (pac's marks, round 2, 2026-12-08: "love wants
 * the ability to turn recording on and off during the meeting" — the
 * button lives IN her Host card):
 *  · `RecordingLine` — everyone on the room page sees the red line while a
 *    recording runs: the consent notice, before they join and while in.
 *    Mounted by /rooms/[slug] above the room's tabs.
 *  · `RecordControl` — Love's Record / Stop, rendered INSIDE the Host card
 *    (RoomHostControls, an operator session only). It drives the call she
 *    has open on this page through the recording bus (Jitsi External API
 *    startRecording {mode:"file"} / stopRecording "file"); her button and
 *    the red line follow Jitsi's own recordingStatusChanged event. Her page
 *    also keeps the page-wide echo (/api/recordings/state) honest, even
 *    when she uses Jitsi's own Record menu.
 * The recorder itself is Jibri on red-hawk (Admiral kit jibri-979318).
 */
const POLL_MS = 20_000;

function useSignal(liveRoom: string): [RecordingSignal, boolean, (p: boolean) => void] {
  const [signal, setSignal] = useState<RecordingSignal>({ attached: false, on: false, error: null });
  const [pending, setPending] = useState(false);
  useEffect(() => subscribeRecording(liveRoom, (s) => { setSignal(s); setPending(false); }), [liveRoom]);
  return [signal, pending, setPending];
}

export function RecordingLine({ slug, liveRoom }: { slug: string; liveRoom: string }) {
  const [signal] = useSignal(liveRoom);
  const [serverOn, setServerOn] = useState(false);

  useEffect(() => {
    let alive = true;
    const read = async () => {
      if (document.visibilityState === "hidden") return;
      try {
        const r = await fetch(`/api/recordings/state?room=${encodeURIComponent(slug)}`, { cache: "no-store" });
        if (r.ok && alive) setServerOn(Boolean(((await r.json()) as { on?: boolean }).on));
      } catch {
        /* the call's own signal still drives the line */
      }
    };
    void read();
    const t = setInterval(read, POLL_MS);
    return () => { alive = false; clearInterval(t); };
  }, [slug]);

  const m = recordControlModel({ host: false, attached: signal.attached, on: indicatorOn(signal, serverOn), pending: false, error: null });
  if (!m.showLine) return null;
  return (
    <div className="rec-bar">
      <p className="rec-line" role="status" aria-live="polite">
        <span className="live-strip-dot rec-dot" aria-hidden="true">●</span>
        <strong>Recording.</strong> This class is being recorded. Anyone in the call can be seen and heard on it.
      </p>
    </div>
  );
}

export function RecordControl({ slug, liveRoom }: { slug: string; liveRoom: string }) {
  const [signal, pending, setPending] = useSignal(liveRoom);

  useEffect(() => {
    if (!signal.attached) return;
    void fetch("/api/recordings/state", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ room: slug, on: signal.on }),
    }).catch(() => {});
  }, [signal.attached, signal.on, slug]);

  const m = recordControlModel({ host: true, attached: signal.attached, on: signal.on, pending, error: signal.error });
  if (!m.button) return null;
  const button = m.button;
  const press = () => {
    if (commandRecording(liveRoom, button.action === "start")) setPending(true);
  };
  return (
    <>
      <button
        type="button"
        className={`btn btn-sm ${button.action === "stop" ? "btn-ghost cl-host__rec cl-host__rec--on" : "btn-ghost cl-host__rec"}`}
        onClick={press}
        disabled={button.disabled}
      >
        {button.label}
      </button>
      {m.hint && <p className={`cl-host__rec-hint${m.hintIsError ? " cl-host__rec-hint--err" : ""}`}>{m.hint}</p>}
    </>
  );
}
