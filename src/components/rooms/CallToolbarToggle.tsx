"use client";

import { useCallback, useSyncExternalStore } from "react";
import { TOOLBAR_PREF_KEY, toolbarAlwaysVisible, type ToolbarPref } from "@/lib/call-config";

/**
 * THE CALL BUTTONS' SHOW/HIDE (Heart Field phase 1, item 3; pac's ruling 3:
 * "a show/hide toggle on the call; a per-user setting if possible").
 *
 * Ours, beside the frame (never laid over Jitsi's own toolbar). "Always
 * show the call buttons" sets Jitsi's `toolbarConfig.alwaysVisible`; off
 * lets Jitsi fade the bar as usual. The choice is kept per person in this
 * browser's localStorage (`oc-call-toolbar`); until they choose: the
 * buttons fade when idle, on every device (pac, block 979,629, reversing
 * round 2's always-shown default; call-config.ts).
 *
 * First paint is the default (hide when idle; no window on the server); a
 * saved "always show" settles right after mount, before the call has booted.
 */
const CHANGED = "oc-call-toolbar-change";
/* a choice that couldn't be saved (private mode) still holds for this visit */
let unsaved: ToolbarPref | null = null;

function subscribe(cb: () => void): () => void {
  window.addEventListener("storage", cb);
  window.addEventListener(CHANGED, cb);
  window.addEventListener("resize", cb);
  return () => {
    window.removeEventListener("storage", cb);
    window.removeEventListener(CHANGED, cb);
    window.removeEventListener("resize", cb);
  };
}

function snapshot(): boolean {
  let stored: string | null = unsaved;
  try {
    stored = window.localStorage.getItem(TOOLBAR_PREF_KEY) ?? unsaved;
  } catch {
    /* private mode — the unsaved choice or the default stands */
  }
  return toolbarAlwaysVisible(stored, window.innerWidth);
}

export function useToolbarPref(): [boolean, (shown: boolean) => void] {
  const shown = useSyncExternalStore(subscribe, snapshot, () => false);
  const choose = useCallback((next: boolean) => {
    const v: ToolbarPref = next ? "shown" : "auto";
    unsaved = v;
    try {
      window.localStorage.setItem(TOOLBAR_PREF_KEY, v);
    } catch {
      /* not saved; this visit still follows the choice */
    }
    window.dispatchEvent(new Event(CHANGED));
  }, []);
  return [shown, choose];
}

export default function CallToolbarToggle({ shown, onChange }: { shown: boolean; onChange: (shown: boolean) => void }) {
  return (
    <label className="cl-call-toggle">
      <input type="checkbox" checked={shown} onChange={(e) => onChange(e.target.checked)} />
      {/* round 2 (pac's mark on pair 10): ONE fixed label — the box says
          on/off; the words never swap under the person's finger */}
      <span>Always show the call buttons</span>
    </label>
  );
}
