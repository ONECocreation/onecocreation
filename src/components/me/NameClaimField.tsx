"use client";

import { useEffect, useRef, useState } from "react";
import { DOOR_NAME_SUFFIX } from "@/components/door/door-machine";
import {
  type Avail,
  availabilityUrl,
  availabilityWords,
  canClaim,
  claimBody,
  cleanWish,
  NAME_MAX,
  NAME_MIN,
  readAvailability,
} from "./name-claim";

/**
 * Claim your community name, right where you are (pac, block 979,3xx). One
 * field shared by the /me constellation card and the /welcome page: type,
 * hear live whether the name is free, press Enter or "claim it", and the
 * star lights without leaving the page. The rules and words are the door's
 * own (see name-claim.ts) — nothing here is a second registry.
 *
 * Accessibility: a real <label> bound to the input; the availability line
 * is aria-live="polite" so a screen reader hears "this name is free" or
 * why not; a save error is role="alert"; Escape cancels when the caller
 * offers a way back. Email members only — a key member's name is claimed
 * with their key at the door.
 */
export default function NameClaimField({
  id,
  alsoCallMe,
  onClaimed,
  onCancel,
  autoFocus = false,
  submitLabel = "claim it",
}: {
  id: string;
  /** set the call-me name too (only when the member has none yet) */
  alsoCallMe: boolean;
  onClaimed: (r: { accountName: string; displayName?: string }) => void;
  onCancel?: () => void;
  autoFocus?: boolean;
  submitLabel?: string;
}) {
  const [wish, setWish] = useState("");
  const [avail, setAvail] = useState<Avail>("idle");
  const [reason, setReason] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  function changed(v: string) {
    const name = cleanWish(v);
    setWish(name);
    setError(null);
    if (timer.current) clearTimeout(timer.current);
    if (name.length < NAME_MIN) { setAvail("idle"); setReason(null); return; }
    setAvail("checking");
    timer.current = setTimeout(async () => {
      try {
        const res = await fetch(availabilityUrl(name));
        const d = await res.json().catch(() => null);
        const read = readAvailability(name, d);
        if (!read) return;
        setAvail(read.avail);
        setReason(read.reason);
      } catch {
        setAvail("idle");
      }
    }, 350);
  }

  async function claim(ev: React.FormEvent) {
    ev.preventDefault();
    if (!canClaim(wish, avail, busy)) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/member/profile", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(claimBody(wish, alsoCallMe)),
      });
      const data = (await res.json().catch(() => null)) as
        | { ok?: boolean; reason?: string; accountName?: string; displayName?: string }
        | null;
      if (!res.ok || !data?.ok) {
        setError(data?.reason ?? "That name couldn't be claimed. Try another.");
        if (res.status === 409) { setAvail("taken"); setReason(data?.reason ?? null); }
        return;
      }
      onClaimed({ accountName: data.accountName ?? wish, displayName: data.displayName });
    } catch {
      setError("couldn't reach the server — try again");
    } finally {
      setBusy(false);
    }
  }

  const statusId = `${id}-status`;
  const errorId = `${id}-error`;
  const ready = canClaim(wish, avail, busy);

  return (
    <form onSubmit={claim} className="kit-name-claim"
      onKeyDown={(e) => { if (e.key === "Escape" && onCancel) { e.preventDefault(); onCancel(); } }}>
      <label htmlFor={id} className="kit-name-claim-label">
        Your community name
      </label>
      <div className="kit-name-claim-pill" data-avail={avail}>
        <input
          id={id} value={wish} onChange={(e) => changed(e.target.value)}
          autoFocus={autoFocus} placeholder="yourname" maxLength={NAME_MAX}
          autoComplete="off" autoCapitalize="none" spellCheck={false} enterKeyHint="done"
          aria-describedby={`${statusId}${error ? ` ${errorId}` : ""}`}
          aria-invalid={avail === "taken" || error ? true : undefined}
          disabled={busy} className="kit-name-claim-input"
        />
        <span aria-hidden className="kit-name-claim-suffix">
          {DOOR_NAME_SUFFIX}
        </span>
      </div>
      <p id={statusId} aria-live="polite" className="kit-name-claim-status" data-avail={avail}>
        {avail === "idle" ? `${NAME_MIN}–${NAME_MAX} letters, numbers or hyphens` : availabilityWords(avail, reason)}
      </p>
      {error && (
        <p id={errorId} role="alert" className="kit-field-error">
          {error}
        </p>
      )}
      <div className="kit-name-claim-actions">
        <button type="submit" className="kit-btn kit-btn-main kit-btn-sm" disabled={!ready}>
          {busy ? "saving…" : submitLabel}
        </button>
        {onCancel && (
          <button type="button" className="kit-btn kit-btn-quiet" onClick={onCancel}>
            not now
          </button>
        )}
      </div>
    </form>
  );
}
