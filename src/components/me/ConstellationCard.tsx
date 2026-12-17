"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import useNostrProfile from "@/hooks/useNostrProfile";
import NameClaimField from "./NameClaimField";
import { CALL_ME_MAX, cleanCallMe } from "./name-claim";

/**
 * YOUR CONSTELLATION (the Admiral's welcome answers, 0018.05.15): what
 * the old five-step wizard demanded up front, offered here as gentle
 * stars to light whenever. Derived from the session + profile — never
 * a wall, never required.
 *
 * TASK-212 (Love's call #33, 01:16:41): `refreshKey` lets a caller who just
 * saved the member's preferred name (EmailMemberPanel's "what would you
 * like to be called" field) re-derive the stars without a page reload — the
 * name the visitor just picked lights the star the same moment, not after a
 * refresh. Omit the prop and this mounts once, same as before.
 *
 * TASK-358 (the Admiral, block 967,926): the classroom-door star is
 * DROPPED (arcade residue — Love gives no classes) and the lightning-
 * wallet star is HIDDEN (no NWC code exists anywhere in this repo). "Dress
 * your profile card" now lights from the SAME live kind-0 signal
 * `MePanel`'s own `ProfileEditor` already reads (`useNostrProfile`,
 * `state === "found"`) instead of a hardcoded `false` — its own npub comes
 * from this card's existing `/api/member/session` fetch, so no other file
 * changes. "Hold your own key" stays present-and-unlit for email members
 * (block 967,919's ruling); its `href` now opens the plain-words explainer
 * at `/me/your-key` — never `/login`, which starts a second, unlinked key
 * session instead of linking one.
 *
 * Block 979,3xx (pac: "i'm not a fan of how the constellation pages link
 * you to another page to register your name. it should be a cohesive easy
 * process."): for an email member the two NAME stars now light IN PLACE.
 * "light it" opens a field right under the star — the community name uses
 * the shared `NameClaimField` (the door's own live availability check and
 * rules, also on /welcome), the call-me name a small save of the same
 * profile route. Success writes the answer straight into this card's state,
 * so the star lights the same moment with no page change and no refetch;
 * `onProfileSaved` tells the host (EmailMemberPanel) so its greeting
 * follows. A key member's name star keeps its door (their name is claimed
 * with the key). "Hold your own key" is unchanged.
 */
type Inline = "name" | "callme";
interface Star { done: boolean; icon: string; t: string; w: string; href: string; inline?: Inline }

interface LettersResp { signedIn?: boolean; email?: string | null }
interface ProfileResp { accountName?: string; displayName?: string }
interface SessionResp { handle?: string; space?: string; npub?: string | null }

export default function ConstellationCard({ refreshKey, onProfileSaved }: {
  refreshKey?: number;
  onProfileSaved?: (p: { accountName?: string; displayName?: string }) => void;
} = {}) {
  const [data, setData] = useState<{ who: LettersResp | null; prof: ProfileResp | null; ses: SessionResp | null } | null>(null);
  /* which star's field is open in place (one at a time) */
  const [open, setOpen] = useState<Inline | null>(null);
  /* what the card just said aloud — "star lit" after a save */
  const [said, setSaid] = useState("");
  const headRef = useRef<HTMLElement>(null);

  /* a save lands straight in this card's own profile state: the star
     lights now, the field closes, focus returns to the card heading so a
     keyboard member is never dropped at the top of the page. */
  function saved(p: { accountName?: string; displayName?: string }, words: string) {
    setData((d) => (d ? { ...d, prof: { ...d.prof, ...Object.fromEntries(Object.entries(p).filter(([, v]) => v != null)) } } : d));
    setOpen(null);
    setSaid(words);
    onProfileSaved?.(p);
    requestAnimationFrame(() => headRef.current?.focus());
  }

  useEffect(() => {
    Promise.all([
      fetch("/api/me/letters", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
      fetch("/api/member/profile").then((r) => (r.ok ? r.json() : null)).catch(() => null),
      fetch("/api/member/session").then((r) => (r.ok ? r.json() : null)).catch(() => null),
    ]).then(([who, prof, ses]) => setData({ who, prof, ses }));
  }, [refreshKey]);

  /* the live kind-0 signal for "dress your profile card" — Named decision
     1(a): read here, off this card's own session fetch, so MeSwitch.tsx's
     bare `<ConstellationCard />` mount (and its test pin) never changes.
     `npub` is null for an email member and for every render before the
     session fetch resolves — the hook no-ops cleanly on null and simply
     never reaches "found", which is exactly the unlit state this star
     wants until then (no "checking…" affordance is ever rendered off it). */
  const { state: profileSignal } = useNostrProfile(data?.ses?.npub ?? null);

  const stars: Star[] | null = !data
    ? null
    : !data.who?.signedIn
      ? []
      : (() => {
          const { who, prof, ses } = data;
          const emailMember = !!who?.email;
          /* key members claimed their @tag at the door — that star is already lit;
             their "hello" face is the kind-0 profile card, not a call-me field */
          const named = emailMember
            ? { done: !!prof?.accountName, t: prof?.accountName ? `named ${prof.accountName}@onecocreation` : "claim your community name", href: "", inline: "name" as const }
            : { done: !!ses?.handle, t: ses?.handle ? `named ${ses.handle}@${ses.space}` : "claim your community name", href: "/welcome" };
          return [
            { done: true, icon: "✦", t: "joined the field", w: "", href: "" },
            { done: named.done, icon: "💫", t: named.t, w: "how the circle knows you", href: named.href, inline: named.inline },
            emailMember
              ? { done: !!prof?.displayName, icon: "🌸", t: prof?.displayName ? `called ${prof.displayName}` : "a call-me name", w: "what Love says hello with", href: "", inline: "callme" as const }
              : { done: profileSignal === "found", icon: "🌸", t: "dress your profile card", w: "the face every nostr app shows for you", href: "/me" },
            { done: !emailMember, icon: "🔑", t: "hold your own key", w: "when you're ready — your name becomes truly yours", href: "/me/your-key" },
          ];
        })();

  if (!stars || stars.length === 0) return null;
  const lit = stars.filter((s) => s.done).length;
  const whole = lit === stars.length;

  /* the sky map (Love's ask, 0018.05.15): four stars in a real figure —
     the swan's four brightest points, the school-portal and zap-wallet
     stars retired from the count (TASK-358). Each lit star appears; lit
     NEIGHBORS get their line, so the constellation genuinely draws itself
     as the walk completes. */
  const SKY: [number, number][] = [[10, 46], [36, 18], [64, 32], [90, 14]];
  const EDGES: [number, number][] = [[0, 1], [1, 2], [2, 3]];
  const gold = "var(--gold-2, #EBCB77)";

  return (
    <div style={{ background: "var(--glass)", border: "1px solid var(--glass-edge)", borderRadius: 18,
      padding: "18px 20px", margin: "18px 0" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
        <div>
          <b ref={headRef} tabIndex={-1} style={{ fontFamily: "var(--font-h3)", fontWeight: 400, fontSize: "1.1rem", color: "var(--ink-strong)", outline: "none" }}>
            Your constellation
          </b>
          <span style={{ display: "block", fontSize: ".72rem", color: whole ? "var(--gold-2, #EBCB77)" : "var(--muted)" }}>
            {whole ? "whole — the figure shines ✨" : `${lit} of ${stars.length} stars lit`}
          </span>
        </div>
        <svg viewBox="0 0 98 64" width="118" height="77" aria-hidden
          style={{ marginLeft: "auto", flexShrink: 0, overflow: "visible",
            filter: whole ? "drop-shadow(0 0 6px rgba(235,203,119,.55))" : "none" }}>
          {EDGES.map(([a, b]) => (
            <line key={`${a}-${b}`} x1={SKY[a][0]} y1={SKY[a][1]} x2={SKY[b][0]} y2={SKY[b][1]}
              stroke={gold} strokeWidth="1"
              opacity={stars[a].done && stars[b].done ? 0.8 : 0.12} />
          ))}
          {SKY.map(([x, y], i) => (
            <circle key={i} cx={x} cy={y} r={stars[i].done ? 3 : 1.8}
              fill={stars[i].done ? gold : "var(--muted, #9a8fae)"}
              opacity={stars[i].done ? 1 : 0.45} />
          ))}
        </svg>
      </div>
      <p aria-live="polite" className="kit-sr-only">{said}</p>
      <div style={{ marginTop: 8 }}>
        {stars.map((s) => {
          const fieldId = s.inline ? `constellation-${s.inline}` : "";
          const isOpen = !s.done && !!s.inline && open === s.inline;
          return (
          <div key={s.inline ?? s.t} className="kit-star">
          <div className="kit-star-row" data-done={s.done}>
            <span aria-hidden>{s.done ? "✦" : "○"}</span>
            <span className="kit-star-text">
              {s.t}
              {s.w && !s.done && <span className="kit-star-why">{s.w}</span>}
            </span>
            {!s.done && s.inline && (
              <button type="button" onClick={() => { setSaid(""); setOpen(isOpen ? null : s.inline!); }}
                aria-expanded={isOpen} aria-controls={`${fieldId}-panel`}
                aria-label={isOpen ? `close: ${s.t}` : `light it: ${s.t}`}
                className="btn-quiet kit-star-light">
                {isOpen ? "close" : "light it"}
              </button>
            )}
            {!s.done && !s.inline && s.href && (
              <Link href={s.href} className="btn-quiet kit-star-light">
                light it
              </Link>
            )}
          </div>
          {isOpen && (
            <div id={`${fieldId}-panel`} className="kit-star-panel">
              {s.inline === "name" ? (
                <NameClaimField id={fieldId} autoFocus alsoCallMe={!data?.prof?.displayName}
                  onCancel={() => setOpen(null)}
                  onClaimed={(r) => saved(r, `star lit — you're ${r.accountName}@onecocreation`)} />
              ) : (
                <CallMeField id={fieldId} onCancel={() => setOpen(null)}
                  onSaved={(displayName) => saved({ displayName }, `star lit — Love will call you ${displayName}`)} />
              )}
            </div>
          )}
          </div>
          );
        })}
      </div>
      <p style={{ margin: "10px 0 0", fontSize: ".7rem", color: "var(--muted)" }}>
        no star is required — the field is yours either way 💛
      </p>
    </div>
  );
}

/** The call-me name, in place: the same `PUT /api/member/profile`
 *  `{ displayName }` save EmailMemberPanel's own field makes. */
function CallMeField({ id, onSaved, onCancel }: { id: string; onSaved: (displayName: string) => void; onCancel: () => void }) {
  const [v, setV] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const want = cleanCallMe(v);

  async function save(ev: React.FormEvent) {
    ev.preventDefault();
    if (!want || busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/member/profile", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ displayName: want }),
      });
      const d = (await res.json().catch(() => null)) as { ok?: boolean; displayName?: string; reason?: string } | null;
      if (!res.ok || !d?.ok) { setError(d?.reason ?? "That didn't save. Try again."); return; }
      onSaved(d.displayName || want);
    } catch {
      setError("couldn't reach the server — try again");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={save} className="kit-name-claim"
      onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); onCancel(); } }}>
      <label htmlFor={id} className="kit-name-claim-label">
        What would you like to be called?
      </label>
      <div className="kit-name-claim-pill">
        <input id={id} value={v} onChange={(e) => { setV(e.target.value); setError(null); }}
          autoFocus maxLength={CALL_ME_MAX} placeholder="your name" autoComplete="nickname" enterKeyHint="done"
          disabled={busy} aria-describedby={error ? `${id}-error` : undefined} aria-invalid={error ? true : undefined}
          className="kit-name-claim-input kit-name-claim-input-plain" />
      </div>
      {error && (
        <p id={`${id}-error`} role="alert" className="kit-field-error">
          {error}
        </p>
      )}
      <div className="kit-name-claim-actions">
        <button type="submit" className="kit-btn kit-btn-main kit-btn-sm" disabled={!want || busy}>
          {busy ? "saving…" : "save it"}
        </button>
        <button type="button" className="kit-btn kit-btn-quiet" onClick={onCancel}>
          not now
        </button>
      </div>
    </form>
  );
}
