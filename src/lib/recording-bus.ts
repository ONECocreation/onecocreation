/**
 * RECORDING BUS (block 979,318): a tiny in-page link between the Jitsi
 * embed (JitsiRoom.tsx, mounted deep inside the room's Stage) and the
 * Record control + indicator (RoomRecording.tsx, mounted by the room page).
 * The embed publishes its External API handle and Jitsi's own
 * `recordingStatusChanged` events here, keyed by the Jitsi room name. The
 * control reads them. No React context to thread through the Stage, so the
 * stage files (where the Heart Field lane works) stay untouched.
 * Client-safe: no server imports.
 */

export interface JitsiCommandApi {
  executeCommand: (command: string, ...args: unknown[]) => void;
}
export interface RecordingSignal {
  /** the embed is mounted and joined-capable (an API handle exists) */
  attached: boolean;
  /** Jitsi says a file recording is running in this conference */
  on: boolean;
  /** Jitsi's last recording error, if any (e.g. not moderator, no recorder free) */
  error: string | null;
}

type Listener = (s: RecordingSignal) => void;
const apis = new Map<string, JitsiCommandApi>();
const signals = new Map<string, RecordingSignal>();
const listeners = new Map<string, Set<Listener>>();
const EMPTY: RecordingSignal = { attached: false, on: false, error: null };

function emit(room: string) {
  const s = signals.get(room) ?? EMPTY;
  listeners.get(room)?.forEach((l) => l(s));
}

export function attachJitsi(room: string, api: JitsiCommandApi): void {
  apis.set(room, api);
  signals.set(room, { ...(signals.get(room) ?? EMPTY), attached: true });
  emit(room);
}

export function detachJitsi(room: string, api: JitsiCommandApi): void {
  if (apis.get(room) !== api) return; // a newer mount already took over
  apis.delete(room);
  signals.set(room, EMPTY);
  emit(room);
}

/** Jitsi External API `recordingStatusChanged` payload: { on, mode, error? }.
 *  Only FILE recordings count (a livestream is not this feature). */
export function recordingStatusFromJitsi(room: string, data: { on?: boolean; mode?: string; error?: string }): void {
  const prev = signals.get(room) ?? EMPTY;
  if (data.mode && data.mode !== "file") return;
  signals.set(room, { ...prev, on: Boolean(data.on), error: data.error ? String(data.error) : null });
  emit(room);
}

export function subscribeRecording(room: string, l: Listener): () => void {
  let set = listeners.get(room);
  if (!set) listeners.set(room, (set = new Set()));
  set.add(l);
  l(signals.get(room) ?? EMPTY);
  return () => {
    set!.delete(l);
  };
}

/** Love's button. Returns false when no embed is mounted (she has not opened the call). */
export function commandRecording(room: string, start: boolean): boolean {
  const api = apis.get(room);
  if (!api) return false;
  if (start) api.executeCommand("startRecording", { mode: "file" });
  else api.executeCommand("stopRecording", "file");
  return true;
}

/**
 * What the room page shows. The call's own signal wins while the embed is
 * attached (it is the truth for everyone in the call); the server echo
 * (/api/recordings/state, Love's button writes it) covers people on the
 * page who have not joined yet. Either one saying "on" shows the red line:
 * fail toward telling people, never toward hiding a recording.
 */
export function indicatorOn(signal: RecordingSignal, serverOn: boolean): boolean {
  return signal.on || serverOn;
}

export interface RecordControlModel {
  /** the red ● Recording line (everyone on the page) */
  showLine: boolean;
  /** Love's button; null for members */
  button: null | { label: string; action: "start" | "stop"; disabled: boolean };
  /** one small line under the button */
  hint: string | null;
  hintIsError: boolean;
}

export function recordControlModel(i: {
  host: boolean;
  attached: boolean;
  on: boolean;
  pending: boolean;
  error: string | null;
}): RecordControlModel {
  const showLine = i.on;
  if (!i.host) return { showLine, button: null, hint: null, hintIsError: false };
  if (i.error) {
    return {
      showLine,
      button: { label: i.on ? "■ Stop recording" : "● Record", action: i.on ? "stop" : "start", disabled: !i.attached || i.pending },
      hint: `Jitsi said: ${i.error}. You need to be in the call as moderator.`,
      hintIsError: true,
    };
  }
  if (!i.attached) {
    return { showLine, button: { label: "● Record", action: "start", disabled: true }, hint: "Open the call first, then press Record.", hintIsError: false };
  }
  if (i.on) {
    return { showLine, button: { label: "■ Stop recording", action: "stop", disabled: i.pending }, hint: i.pending ? "Stopping…" : null, hintIsError: false };
  }
  return {
    showLine,
    button: { label: "● Record", action: "start", disabled: i.pending },
    hint: i.pending ? "Starting the recorder (up to half a minute)…" : "Everyone in the room will see a red Recording notice.",
    hintIsError: false,
  };
}
