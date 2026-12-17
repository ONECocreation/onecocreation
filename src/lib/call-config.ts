/**
 * THE ROOM CALL'S SETTINGS (Heart Field phase 1, block 979,3xx; pac's
 * rulings of 2026-12-08, briefings/oc-rooms-rulings-2026-12-08.md).
 *
 * Pure and client-safe: no server imports, so JitsiRoom.tsx (a client
 * leaf) and the tests can both read it. Everything here rides the embed's
 * own `configOverwrite` (the iframe-overwritable keys of jitsi-meet-web
 * 1.0.9365); nothing here changes the Jitsi server.
 *
 * Two views of the SAME call:
 *  · MEMBER — joins muted (ruling 4), camera off until the member turns it
 *    on at the prejoin card (ruling 4: "members choose whether to start
 *    their camera"), the safe toolbar (no screen share unless the room
 *    allows it, ruling 5), raise hand kept in the main bar on phones.
 *  · HOST — Love (an operator session on the room page, ruling 1): the
 *    server's full toolbar (screen share, participants and moderation),
 *    straight in without the prejoin card (one click), her mic and camera
 *    on.
 *
 * The toolbar's show/hide (ruling 3) is `toolbarConfig.alwaysVisible`,
 * chosen per person and kept in that browser's localStorage. Default:
 * HIDE WHEN IDLE on every device (pac, block 979,629, reversing #215
 * round 2's always-shown default); anyone can tick "Always show the call
 * buttons", remembered per person.
 */

/** The member toolbar: the /reading guest list (JitsiRoom.tsx's
 *  GUEST_TOOLBAR_BUTTONS — the server's house list minus 'desktop'), kept
 *  in sync by the test. 'desktop' is added only when the room lets members
 *  share (ruling 5). */
export const MEMBER_TOOLBAR_BASE = [
  "camera",
  "chat",
  "fullscreen",
  "hangup",
  "microphone",
  "participants-pane",
  "raisehand",
  "settings",
  "tileview",
  "toggle-camera",
  "videoquality",
  "select-background",
] as const;

export function memberToolbarButtons(allowShare: boolean): string[] {
  return allowShare ? [...MEMBER_TOOLBAR_BASE, "desktop"] : [...MEMBER_TOOLBAR_BASE];
}

/**
 * Which buttons stay OUT FRONT, most important first. Jitsi 9365 picks
 * the main bar by the iframe's width from a fixed table (10 buttons at
 * ≥675px, 9 ≥625, 8 ≥565, 6 ≥470, 5 ≥420, 4 ≥370, 3 ≥225) and, when
 * `mainToolbarButtons` is set, swaps each row for the entry of the SAME
 * LENGTH (the bundle maps entries by `order.length`). So we hand it one
 * entry per row length, cut from this one priority list: on a phone
 * (3 or 4 buttons) that is mic, camera, raise hand (+ chat). Hang-up and
 * the "⋯" menu are always drawn by Jitsi beside these. A button the
 * toolbar doesn't carry (desktop when sharing is off) is skipped.
 */
export const MAIN_BAR_PRIORITY = [
  "microphone",
  "camera",
  "raisehand",
  "chat",
  "desktop",
  "participants-pane",
  "tileview",
  "toggle-camera",
  "fullscreen",
  "settings",
  "select-background",
  "videoquality",
] as const;

/** Jitsi's own row lengths (the thresholds table in app.bundle.min.js). */
export const MAIN_BAR_LENGTHS = [3, 4, 5, 6, 8, 9, 10] as const;

export function mainToolbarButtons(toolbar: readonly string[]): string[][] {
  const order = MAIN_BAR_PRIORITY.filter((b) => toolbar.includes(b));
  return MAIN_BAR_LENGTHS.filter((n) => n <= order.length).map((n) => order.slice(0, n));
}

/** Member config, merged over JitsiRoom's base `configOverwrite`. */
export function memberCallOverwrite(opts: { allowShare: boolean; toolbarAlwaysVisible: boolean }): Record<string, unknown> {
  const toolbar = memberToolbarButtons(opts.allowShare);
  return {
    prejoinConfig: { enabled: true },
    startWithAudioMuted: true,
    startWithVideoMuted: true,
    toolbarButtons: toolbar,
    mainToolbarButtons: mainToolbarButtons(toolbar),
    toolbarConfig: { alwaysVisible: opts.toolbarAlwaysVisible },
  };
}

/** Host config (Love): no `toolbarButtons` key, so the server's full list
 *  (screen share included) stands; raise hand still kept in front. */
export const HOST_TOOLBAR_FOR_ORDER = [...MEMBER_TOOLBAR_BASE, "desktop"] as const;

export function hostCallOverwrite(opts: { toolbarAlwaysVisible: boolean }): Record<string, unknown> {
  return {
    prejoinConfig: { enabled: false },
    startWithAudioMuted: false,
    startWithVideoMuted: false,
    mainToolbarButtons: mainToolbarButtons(HOST_TOOLBAR_FOR_ORDER),
    toolbarConfig: { alwaysVisible: opts.toolbarAlwaysVisible },
  };
}

/* ── the per-person show/hide ─────────────────────────────────────────── */

export const TOOLBAR_PREF_KEY = "oc-call-toolbar";
export type ToolbarPref = "shown" | "auto";

/** 640px is the house's phone line (kit.css). The default does not depend
 *  on it: the buttons fade when idle everywhere until the person chooses
 *  (pac, block 979,629; round 2's "always shown" default is reversed). */
export const PHONE_MAX_WIDTH = 640;
export function defaultToolbarPref(_viewportWidth: number): ToolbarPref {
  void _viewportWidth;
  return "auto";
}

/** A stored value, read honestly: anything but the two words = no choice. */
export function parseToolbarPref(raw: string | null | undefined): ToolbarPref | null {
  return raw === "shown" || raw === "auto" ? raw : null;
}

export function toolbarAlwaysVisible(stored: string | null | undefined, viewportWidth: number): boolean {
  return (parseToolbarPref(stored) ?? defaultToolbarPref(viewportWidth)) === "shown";
}
