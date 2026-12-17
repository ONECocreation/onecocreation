/**
 * lane/oc-meditation-member (block 978,929, the Admiral's go 2026-12-05):
 * people who are already signed up stop seeing the free-meditation sign-up.
 *
 * Two signals say "this visitor is already on the list":
 *  - a signed-in member — the SAME check the news page's BeInTheKnow makes
 *    (GET /api/me/letters → `signedIn`). A member is treated as on the
 *    letters there today, and here alike.
 *  - this browser joined through SubscribeForm (the `oc-subscribed`
 *    localStorage marker, set on a successful /api/subscribe). A different
 *    device still sees the ask once (accepted by the Admiral).
 *
 * Pure helpers with injected storage/fetch, so the node test runner can pin
 * every branch without a DOM. Every failure answers "a guest" — today's
 * behaviour — and never throws (a popup must never error the page).
 */

/** The browser's "I joined the letters" marker (localStorage). */
export const SUBSCRIBED_KEY = "oc-subscribed";

/** The popups whose purpose IS the letters / free meditation ask. A member
 *  (or a subscribed browser) never sees these; every other popup still
 *  shows to everyone. The registry carries no purpose field, so the list is
 *  named here: add a popup's name to skip it for members too. */
export const MEMBER_SKIP_POPUPS: readonly string[] = ["free-guide"];

type GetStore = Pick<Storage, "getItem"> | null | undefined;
type SetStore = Pick<Storage, "setItem"> | null | undefined;

/** window.localStorage, or null where there is none / it throws (private mode). */
export function browserStorage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

export function hasSubscribedMarker(storage: GetStore = browserStorage()): boolean {
  try {
    return storage?.getItem(SUBSCRIBED_KEY) === "1";
  } catch {
    return false;
  }
}

export function markSubscribed(storage: SetStore = browserStorage()): void {
  try {
    storage?.setItem(SUBSCRIBED_KEY, "1");
  } catch {
    /* private mode / quota — the ask simply shows again next time */
  }
}

/** BeInTheKnow's check: is a member signed in on this browser? Any failure = no. */
export async function isSignedInMember(
  fetchFn: typeof fetch = (...a) => fetch(...a),
): Promise<boolean> {
  try {
    const r = await fetchFn("/api/me/letters", { cache: "no-store" });
    if (!r.ok) return false;
    const d = (await r.json()) as { signedIn?: boolean } | null;
    return !!d?.signedIn;
  } catch {
    return false;
  }
}

/**
 * Should PopupHost hold back popup `name` for this visitor? Only the
 * letters/meditation popups are ever held back; the marker is read first
 * (no request), the member check only when it is needed.
 */
export async function skipPopupForVisitor(
  name: string,
  deps: { storage?: GetStore; fetchFn?: typeof fetch } = {},
): Promise<boolean> {
  if (!MEMBER_SKIP_POPUPS.includes(name)) return false;
  const storage = "storage" in deps ? deps.storage : browserStorage();
  if (hasSubscribedMarker(storage)) return true;
  return isSignedInMember(deps.fetchFn);
}
