"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import Button from "@/components/kit/Button";
import useMemberSession, { applyMemberSession } from "@/hooks/useMemberSession";
import { ReadingSignInCard } from "@/components/rooms/ReadingSignInBox";
import { READING_PAGE_PATH } from "@/lib/reading-room";

/**
 * T-630 (mockup) - every signed-out "Sign me up" on /reading opens THIS
 * sheet over the page instead of jumping to #sign-up. The Admiral (971,859):
 * "sign me up, then a box pop that would either let them put in their
 * mailbox or it says already have an account / sign in option. we dont want
 * to pop them to another page."
 *
 * One tiny module store holds open/closed so the three triggers (agenda
 * rows, stage card, stage door) need no shared provider; the sheet is
 * mounted once by /reading. The body is ReadingSignInCard itself: same
 * email -> six-digit code -> keep me posted submit path as the bottom box,
 * and the "Already have an account? Sign in" line switches the SAME card to
 * its sign-in view (same /api/auth/email routes, no list sign-up).
 * The bottom #keep-posted section stays for people who scroll there.
 */

let isOpen = false;
/* lane/oc-reading-popup-home (block 978,214): which box is open. "reading"
   is today's /reading sheet, untouched; "home" is Love's welcome box on the
   home page's two weekly reading buttons. Closing always resets to
   "reading", so a later /reading open never wears the home words. */
type SheetVariant = "reading" | "home";
let variant: SheetVariant = "reading";
/* How many sheets are mounted on this page. A home reading button only
   opens the box when one is here to open; otherwise it stays a plain link
   to /reading (the Puck editor, /style previews, /support's door card). */
let mounted = 0;
export const sheetIsMounted = () => mounted > 0;
const listeners = new Set<() => void>();
function setOpen(next: boolean) {
  isOpen = next;
  if (!next) variant = "reading";
  listeners.forEach((l) => l());
}
function subscribe(l: () => void) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}
export const openSignUpSheet = () => setOpen(true);
export const closeSignUpSheet = () => setOpen(false);
/** The home page's weekly reading buttons open the box in its home words. */
export const openHomeReadingSheet = () => {
  variant = "home";
  setOpen(true);
};

export const SHEET_LABEL = "Sign me up";
export const SHEET_SWITCH_TO_SIGN_IN = "Sign in";
export const SHEET_SWITCH_TO_SIGN_UP = "Sign me up";
export const SHEET_HAVE_ACCOUNT = "Already have an account? ";
export const SHEET_NEW_HERE = "New here? ";

/* ── Love's words for the home page's box (her text to the Admiral, block
   978,214). Hers to change: every string the home box shows lives HERE. ── */
export const HOME_WELCOME = "Welcome to the Heart Field where Magic Lives!";
export const HOME_SIGN_IN_ASK = "Please login";
export const HOME_SIGN_UP_ASK = "No login? Just one more step";
/** The quiet way through for someone who won't sign in (Lumen's default,
    not ruled): /reading's countdown is open to everyone today. */
export const HOME_THROUGH_LINK = "Not now, take me to the reading";
/** Which of her two asks the box opens on. Her order: "Please login" first. */
export const HOME_FIRST_MODE: "sign-in" | "sign-up" = "sign-in";

/** Should a home reading button open the box instead of following its link?
    Only for a visitor the session check has answered "signed out", and only
    when a box is mounted to open. Unknown, error, or signed in: the link. */
export function shouldOpenHomeSheet(s: { checked: boolean; member: unknown; status: string; mounted: boolean }): boolean {
  return s.mounted && s.checked && !s.member && s.status === "signed-out";
}

/** The trigger every signed-out Sign me up uses: a button, never a link. */
export function SignUpSheetTrigger({ className = "kit-btn kit-btn-main kit-btn-sm" }: { className?: string }) {
  return (
    <button type="button" className={className} aria-haspopup="dialog" onClick={openSignUpSheet}>
      {SHEET_LABEL}
    </button>
  );
}

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select, textarea, [tabindex]:not([tabindex="-1"])';

export default function SignMeUpSheet() {
  const open = useSyncExternalStore(subscribe, () => isOpen, () => false);
  const { member } = useMemberSession();
  const router = useRouter();
  /* each box keeps its own view: /reading's starts on sign-up as today, the
     home box on Love's first ask; switching one never moves the other */
  const [readingMode, setReadingMode] = useState<"sign-up" | "sign-in">("sign-up");
  const [homeMode, setHomeMode] = useState<"sign-up" | "sign-in">(HOME_FIRST_MODE);
  const panelRef = useRef<HTMLDivElement>(null);
  const returnRef = useRef<HTMLElement | null>(null);
  const home = open && variant === "home";
  const mode = home ? homeMode : readingMode;
  const setMode = home ? setHomeMode : setReadingMode;

  useEffect(() => {
    mounted += 1;
    return () => {
      mounted -= 1;
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    returnRef.current = document.activeElement as HTMLElement | null;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const panel = panelRef.current;
    panel?.querySelector<HTMLElement>("input")?.focus({ preventScroll: true });
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        closeSignUpSheet();
        return;
      }
      if (e.key !== "Tab" || !panel) return;
      const items = Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE));
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
      returnRef.current?.focus?.({ preventScroll: true });
    };
  }, [open]);

  // a member who signs in (or arrives signed in) never sees the sheet
  useEffect(() => {
    if (member && isOpen) closeSignUpSheet();
  }, [member]);

  if (!open || member || typeof document === "undefined") return null;

  const signIn = mode === "sign-in";
  return createPortal(
    <div className="kit-sheet-backdrop" onClick={closeSignUpSheet}>
      <div
        className="kit-sheet"
        role="dialog"
        aria-modal="true"
        aria-label={home ? HOME_WELCOME : signIn ? "Sign in" : "Sign me up"}
        ref={panelRef}
        onClick={(e) => e.stopPropagation()}
      >
        <Button variant="quiet" sm className="kit-sheet-close" aria-label="Close" onClick={closeSignUpSheet}>
          Close
        </Button>
        {home && <h2 className="kit-h2 kit-sheet-welcome">{HOME_WELCOME}</h2>}
        <ReadingSignInCard
          key={mode}
          embedded
          mode={mode}
          member={null}
          heading={home ? (signIn ? HOME_SIGN_IN_ASK : HOME_SIGN_UP_ASK) : undefined}
          onVerified={(result) => {
            applyMemberSession({ handle: result.handle, space: result.space, npub: null });
            closeSignUpSheet();
            // the home box sends them on to the stage; /reading stays put
            if (home) router.push(READING_PAGE_PATH);
            else router.refresh();
          }}
        />
        <p className="kit-text-quiet kit-sheet-switch">
          {home ? (signIn ? "" : SHEET_HAVE_ACCOUNT) : signIn ? SHEET_NEW_HERE : SHEET_HAVE_ACCOUNT}
          <a
            href="#sign-up"
            onClick={(e) => {
              e.preventDefault();
              setMode(signIn ? "sign-up" : "sign-in");
            }}
          >
            {home
              ? signIn ? HOME_SIGN_UP_ASK : HOME_SIGN_IN_ASK
              : signIn ? SHEET_SWITCH_TO_SIGN_UP : SHEET_SWITCH_TO_SIGN_IN}
          </a>
        </p>
        {home && (
          <p className="kit-text-quiet kit-sheet-switch">
            <a href={READING_PAGE_PATH} onClick={closeSignUpSheet}>{HOME_THROUGH_LINK}</a>
          </p>
        )}
      </div>
    </div>,
    document.body,
  );
}
